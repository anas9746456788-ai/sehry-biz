import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, companyScopeWhere, requireFinanceAccess } from "@/lib/auth";
import { payrollAmountInWords } from "@/lib/payroll-amount-words";
import { buildPayrollPreview, parsePayrollPreview, payrollPreviewFingerprint } from "@/lib/payroll-preview";
import { prisma } from "@/lib/prisma";
import { salesDate } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { bodyObject } from "@/lib/staff-ledger";
import { assertPeriodOpen } from "@/lib/fiscal-period";

export async function GET() {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const runs = await prisma.payrollRun.findMany({
      where: companyScopeWhere(user),
      select: { id: true, companyId: true, payMonth: true, payDate: true, status: true, createdAt: true,
        company: { select: { nameEn: true, nameAr: true } }, _count: { select: { salarySlips: true } } },
      orderBy: [{ payMonth: "desc" }, { id: "desc" }],
    });
    return jsonResponse(runs, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const raw = bodyObject(await readJson(request));
    const input = parsePayrollPreview(raw);
    assertCompanyAccess(user, input.companyId);
    if (typeof raw.previewFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(raw.previewFingerprint)) throw new ApiError(400, "PREVIEW_REQUIRED");
    if (typeof raw.payDate !== "string") throw new ApiError(400, "INVALID_DATE");
    const payDate = salesDate(raw.payDate);
    if (payDate < input.start) throw new ApiError(400, "INVALID_DATE");
    const result = await prisma.$transaction(async (tx) => {
      await assertPeriodOpen(tx, input.companyId, payDate);
      const employeeIds = input.entries.map((entry) => entry.employeeId);
      await tx.$queryRaw`SELECT id FROM employees WHERE id IN (${Prisma.join(employeeIds)}) ORDER BY id FOR UPDATE`;
      const existing = await tx.salarySlip.findFirst({ where: { empId: { in: employeeIds }, payrollRun: { payMonth: input.start } }, select: { id: true } });
      if (existing) throw new ApiError(409, "DUPLICATE_EMPLOYEE_PAYROLL");
      const preview = await buildPayrollPreview(tx, input);
      if (payrollPreviewFingerprint(input, preview) !== raw.previewFingerprint) throw new ApiError(409, "PREVIEW_CHANGED");
      const run = await tx.payrollRun.create({ data: {
        companyId: input.companyId, payMonth: input.start, payDate, status: "DRAFT", preparedBy: BigInt(user.id),
      } });
      await tx.salarySlip.createMany({ data: preview.rows.map((row, index) => {
        const words = payrollAmountInWords(row.netSalary.toFixed(2));
        return {
        gosiWageBase: (preview.rows[index] as typeof preview.rows[number] & {gosiWageBase?: Prisma.Decimal}).gosiWageBase ?? new Prisma.Decimal(0),
        gosiEmployeeShare: (preview.rows[index] as typeof preview.rows[number] & {gosiEmployeeShare?: Prisma.Decimal}).gosiEmployeeShare ?? new Prisma.Decimal(0),
        gosiEmployerShare: (preview.rows[index] as typeof preview.rows[number] & {gosiEmployerShare?: Prisma.Decimal}).gosiEmployerShare ?? new Prisma.Decimal(0),
        slipNo: `SLIP-${run.id}-${index + 1}`, payrollRunId: run.id, companyId: input.companyId, empId: row.employee.id,
        shopId: row.employee.shopId, basicSalary: row.basicSalary, housingAllowance: row.housingAllowance,
        transportAllowance: row.transportAllowance, otherAllowances: row.otherAllowances, overtimePay: row.overtimePay,
        grossSalary: row.grossSalary, gosiDeduction: row.gosiDeduction, unpaidLeaveDeduction: row.unpaidLeaveDeduction,
        advanceDeduction: row.advanceDeduction, statutoryDeductionArt91: row.statutoryDeductionArt91,
        otherDeductions: row.otherDeductions, totalDeductions: row.totalDeductions, netSalary: row.netSalary,
        amountInWordsEn: words.en, amountInWordsAr: words.ar,
        remainingAdvanceSnapshot: row.outstandingAdvance.minus(row.advanceDeduction), paymentMethod: row.employee.paymentMethod,
        extEmployerSnapshot: row.employee.extEmployerName, careOfSnapshot: row.employee.careOfDetails,
        };
      }) });
      const slips = await tx.salarySlip.findMany({ where: { payrollRunId: run.id }, select: { id: true, empId: true } });
      const entryByEmployee = new Map(input.entries.map((entry) => [entry.employeeId, entry]));
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "payroll_runs", recordId: run.id, action: "CREATE",
        newValuesJson: { companyId: String(run.companyId), payMonth: input.start.toISOString(), payDate: payDate.toISOString(),
          status: "DRAFT", employeeCount: slips.length, salaryBasis: preview.salaryBasis, advanceBalanceBasis: preview.advanceBalanceBasis } } });
      await tx.auditLog.createMany({ data: slips.map((slip) => {
        const entry = entryByEmployee.get(slip.empId);
        if (!entry) throw new ApiError(409, "INVALID_PAYROLL");
        return { userId: BigInt(user.id), tableName: "salary_slips", recordId: slip.id, action: "CREATE",
          newValuesJson: { payrollRunId: String(run.id), employeeId: String(slip.empId), overtimeHours: entry.overtimeHours,
            actualHourlyWage: entry.actualHourlyWage, basicHourlyWage: entry.basicHourlyWage, dailyWage: entry.dailyWage,
            gosiContributionBase: entry.gosiContributionBase, gosiRatePercent: entry.gosiRatePercent } };
      }) });
      return { id: run.id, status: run.status, employeeCount: slips.length };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60000 });
    return jsonResponse(result, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return Response.json({ error: "DUPLICATE_PAYROLL" }, { status: 409 });
    return apiError(error);
  }
}
