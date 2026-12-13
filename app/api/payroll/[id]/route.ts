import { ApiError, apiError, assertSameOrigin } from "@/lib/api";
import { assertCompanyAccess, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const user = await requireFinanceAccess();
    const id = salesId((await params).id);
    const run = await prisma.payrollRun.findUnique({
      where: { id },
      include: { company: { select: { id: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } },
        salarySlips: { include: { employee: { select: { empCode: true, nameEn: true, nameAr: true } } }, orderBy: { id: "asc" } } },
    });
    if (!run) throw new ApiError(404, "NOT_FOUND");
    assertCompanyAccess(user, run.companyId);
    return jsonResponse(run, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const id = salesId((await params).id);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM payroll_runs WHERE id = ${id} FOR UPDATE`;
      const run = await tx.payrollRun.findUnique({ where: { id }, include: { salarySlips: true } });
      if (!run) throw new ApiError(404, "NOT_FOUND");
      assertCompanyAccess(user, run.companyId);
      if (run.status !== "DRAFT") throw new ApiError(409, "PAYROLL_LOCKED");
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "payroll_runs", recordId: id, action: "DELETE",
        oldValuesJson: { companyId: String(run.companyId), payMonth: run.payMonth.toISOString(), status: run.status, employeeCount: run.salarySlips.length } } });
      await tx.auditLog.createMany({ data: run.salarySlips.map((slip) => ({
        userId: BigInt(user.id), tableName: "salary_slips", recordId: slip.id, action: "DELETE",
        oldValuesJson: { payrollRunId: String(id), employeeId: String(slip.empId), basicSalary: slip.basicSalary.toFixed(2),
          housingAllowance: slip.housingAllowance.toFixed(2), transportAllowance: slip.transportAllowance.toFixed(2),
          otherAllowances: slip.otherAllowances.toFixed(2), overtimePay: slip.overtimePay.toFixed(2), grossSalary: slip.grossSalary.toFixed(2),
          gosiDeduction: slip.gosiDeduction.toFixed(2), unpaidLeaveDeduction: slip.unpaidLeaveDeduction.toFixed(2),
          advanceDeduction: slip.advanceDeduction.toFixed(2), statutoryDeductionArt91: slip.statutoryDeductionArt91.toFixed(2),
          otherDeductions: slip.otherDeductions.toFixed(2), totalDeductions: slip.totalDeductions.toFixed(2),
          netSalary: slip.netSalary.toFixed(2), remainingAdvanceSnapshot: slip.remainingAdvanceSnapshot.toFixed(2) },
      })) });
      await tx.salarySlip.deleteMany({ where: { payrollRunId: id } });
      await tx.payrollRun.delete({ where: { id } });
    }, { timeout: 60000 });
    return Response.json({ deleted: true });
  } catch (error) {
    return apiError(error);
  }
}
