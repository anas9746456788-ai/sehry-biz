import { ApiError, apiError } from "@/lib/api";
import { assertCompanyAccess, parseId, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireFinanceAccess();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404, "NOT_FOUND");
    const period = await prisma.fiscalPeriod.findUnique({ where: { id } });
    if (!period) throw new ApiError(404, "NOT_FOUND");
    assertCompanyAccess(user, period.companyId);
    const monthEnd = new Date(period.endDate); monthEnd.setUTCDate(monthEnd.getUTCDate() + 1);
    const [openSales, submittedDeposits, draftPayroll, draftRecon] = await Promise.all([
      prisma.dailyPosSale.count({ where: { companyId: period.companyId, saleDate: { gte: period.startDate, lt: monthEnd }, isLocked: false } }),
      prisma.cashDeposit.count({ where: { companyId: period.companyId, depositDate: { gte: period.startDate, lt: monthEnd }, status: "SUBMITTED" } }),
      prisma.payrollRun.count({ where: { companyId: period.companyId, payMonth: { gte: period.startDate, lt: monthEnd }, status: "DRAFT" } }),
      prisma.bankReconciliation.count({ where: { companyId: period.companyId, status: "DRAFT", statementFromDate: { gte: period.startDate }, statementToDate: { lte: period.endDate } } }),
    ]);
    return jsonResponse({ openSales, submittedDeposits, draftPayroll, draftRecon,
      ready: openSales + submittedDeposits + draftPayroll + draftRecon === 0 });
  } catch (error) { return apiError(error); }
}
