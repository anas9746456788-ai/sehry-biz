import { Prisma } from "@prisma/client";
import { postPayroll } from "@/lib/accounting";
import { recordAdvanceDeduction } from "@/lib/advance-deduction";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { saudiToday } from "@/lib/expiry";
import { buildPayrollPreview, parsePayrollPreview } from "@/lib/payroll-preview";
import { prisma } from "@/lib/prisma";
import { salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { bodyObject } from "@/lib/staff-ledger";
import { assertPeriodOpen } from "@/lib/fiscal-period";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const body = bodyObject(await readJson(request));
    if (body.confirmDeductions !== true) throw new ApiError(400, "CONFIRMATION_REQUIRED");
    const id = salesId((await params).id);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM payroll_runs WHERE id = ${id} FOR UPDATE`;
      const run = await tx.payrollRun.findUnique({ where: { id }, include: { salarySlips: { orderBy: { id: "asc" } } } });
      if (!run) throw new ApiError(404, "NOT_FOUND");
      await assertPeriodOpen(tx, run.companyId, run.payDate);
      if (run.status !== "DRAFT") throw new ApiError(409, "PAYROLL_LOCKED");
      if (!run.salarySlips.length) throw new ApiError(409, "INVALID_PAYROLL");
      if (run.payDate > saudiToday() && run.salarySlips.some((slip) => slip.advanceDeduction.gt(0))) {
        throw new ApiError(409, "FUTURE_DEDUCTION");
      }
      const employeeIds = run.salarySlips.map((slip) => slip.empId);
      await tx.$queryRaw`SELECT id FROM employees WHERE id IN (${Prisma.join(employeeIds)}) ORDER BY id FOR UPDATE`;
      const monthEnd = new Date(Date.UTC(run.payMonth.getUTCFullYear(), run.payMonth.getUTCMonth() + 1, 1));
      await tx.$queryRaw`SELECT id FROM salary_advances WHERE company_id = ${run.companyId}
        AND emp_id IN (${Prisma.join(employeeIds)}) AND advance_date < ${monthEnd} ORDER BY id FOR UPDATE`;
      const histories = await tx.auditLog.findMany({ where: { tableName: "salary_slips", action: "CREATE",
        recordId: { in: run.salarySlips.map((slip) => slip.id) } }, select: { recordId: true, newValuesJson: true } });
      const bySlip = new Map<bigint, Prisma.JsonValue>();
      for (const history of histories) {
        if (bySlip.has(history.recordId)) throw new ApiError(409, "INVALID_PAYROLL");
        bySlip.set(history.recordId, history.newValuesJson);
      }
      const input = parsePayrollPreview({
        companyId: String(run.companyId), month: run.payMonth.toISOString().slice(0, 7), confirmCurrentData: true,
        entries: run.salarySlips.map((slip) => {
          const history = bySlip.get(slip.id);
          if (!history || typeof history !== "object" || Array.isArray(history) ||
            history.payrollRunId !== String(id) || history.employeeId !== String(slip.empId)) throw new ApiError(409, "INVALID_PAYROLL");
          return { employeeId: String(slip.empId), overtimeHours: history.overtimeHours, actualHourlyWage: history.actualHourlyWage,
            basicHourlyWage: history.basicHourlyWage, dailyWage: history.dailyWage, gosiContributionBase: history.gosiContributionBase,
            gosiRatePercent: history.gosiRatePercent, advanceDeduction: slip.advanceDeduction.toFixed(2),
            statutoryDeductionArt91: slip.statutoryDeductionArt91.toFixed(2), otherDeductions: slip.otherDeductions.toFixed(2) };
        }),
      });
      let preview;
      try {
        preview = await buildPayrollPreview(tx, input);
      } catch (error) {
        if (error instanceof ApiError && error.status === 400) throw new ApiError(409, "PAYROLL_CHANGED");
        throw error;
      }
      const amountFields = ["basicSalary", "housingAllowance", "transportAllowance", "otherAllowances", "overtimePay", "grossSalary",
        "gosiDeduction", "unpaidLeaveDeduction", "advanceDeduction", "statutoryDeductionArt91", "otherDeductions",
        "totalDeductions", "netSalary", "gosiWageBase", "gosiEmployeeShare", "gosiEmployerShare"] as const;
      for (let index = 0; index < run.salarySlips.length; index += 1) {
        const slip = run.salarySlips[index], row = preview.rows[index];
        if (amountFields.some((field) => !slip[field].equals(row[field])) || slip.empId !== row.employee.id ||
          slip.shopId !== row.employee.shopId || slip.paymentMethod !== row.employee.paymentMethod ||
          slip.extEmployerSnapshot !== row.employee.extEmployerName || slip.careOfSnapshot !== row.employee.careOfDetails ||
          !slip.remainingAdvanceSnapshot.equals(row.outstandingAdvance.minus(row.advanceDeduction))) {
          throw new ApiError(409, "PAYROLL_CHANGED");
        }
      }
      const advances = await tx.salaryAdvance.findMany({ where: { companyId: run.companyId, empId: { in: employeeIds },
        advanceDate: { lt: monthEnd, lte: run.payDate }, status: "OPEN" }, orderBy: [{ advanceDate: "asc" }, { id: "asc" }] });
      const dateText = run.payDate.toISOString().slice(0, 10);
      for (const slip of run.salarySlips) {
        let remaining = slip.advanceDeduction;
        for (const advance of advances) {
          if (remaining.isZero()) break;
          if (advance.empId !== slip.empId) continue;
          const amount = Prisma.Decimal.min(remaining, advance.remainingBalance);
          await recordAdvanceDeduction(tx, advance, dateText, amount, BigInt(user.id), id);
          remaining = remaining.minus(amount);
        }
        if (!remaining.isZero()) throw new ApiError(409, "ADVANCE_ALLOCATION_CHANGED");
      }
      const approved = await tx.payrollRun.update({ where: { id }, data: { status: "APPROVED",
        approvedBy: BigInt(user.id), approvedAt: new Date() } });
      await postPayroll(tx, approved.id, BigInt(user.id));
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "payroll_runs", recordId: id, action: "APPROVE",
        oldValuesJson: { status: "DRAFT" }, newValuesJson: { status: "APPROVED", employeeCount: run.salarySlips.length,
          deductionDate: dateText, paymentRecorded: false } } });
      return { id: approved.id, status: approved.status };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60000 });
    return jsonResponse(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
