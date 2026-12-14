import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404, "NOT_FOUND");
    const body = await readJson(request);
    const lockNote = body && typeof body === "object" && !Array.isArray(body) &&
      typeof (body as Record<string, unknown>).lockNote === "string"
      ? (body as Record<string, unknown>).lockNote as string : "";
    const row = await prisma.$transaction(async (tx) => {
      const period = await tx.fiscalPeriod.findUnique({ where: { id } });
      if (!period) throw new ApiError(404, "NOT_FOUND");
      if (period.status === "LOCKED") throw new ApiError(409, "PERIOD_ALREADY_LOCKED");
      const monthEnd = new Date(period.endDate); monthEnd.setUTCDate(monthEnd.getUTCDate() + 1);
      const [openSales, submittedDeposits, draftPayroll, draftRecon] = await Promise.all([
        tx.dailyPosSale.count({ where: { companyId: period.companyId, saleDate: { gte: period.startDate, lt: monthEnd }, isLocked: false } }),
        tx.cashDeposit.count({ where: { companyId: period.companyId, depositDate: { gte: period.startDate, lt: monthEnd }, status: "SUBMITTED" } }),
        tx.payrollRun.count({ where: { companyId: period.companyId, payMonth: { gte: period.startDate, lt: monthEnd }, status: "DRAFT" } }),
        tx.bankReconciliation.count({ where: { companyId: period.companyId, status: "DRAFT", statementFromDate: { gte: period.startDate }, statementToDate: { lte: period.endDate } } }),
      ]);
      if (openSales + submittedDeposits + draftPayroll + draftRecon > 0) throw new ApiError(409, "PERIOD_NOT_READY");
      const locked = await tx.fiscalPeriod.update({ where: { id }, data: {
        status: "LOCKED", lockedById: BigInt(user.id), lockedAt: new Date(),
        lockNote: lockNote.trim().slice(0,500) || null,
      } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "fiscal_periods", recordId: id,
        action: "PERIOD_LOCK", newValuesJson: { name: period.name } } });
      return locked;
    });
    return jsonResponse(row);
  } catch (error) { return apiError(error); }
}
