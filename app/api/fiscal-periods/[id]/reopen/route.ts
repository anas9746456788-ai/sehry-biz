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
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
    const reason = (body as Record<string, unknown>).reopenReason;
    if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 500) throw new ApiError(400, "REOPEN_REASON_REQUIRED");
    const row = await prisma.$transaction(async (tx) => {
      const period = await tx.fiscalPeriod.findUnique({ where: { id } });
      if (!period) throw new ApiError(404, "NOT_FOUND");
      if (period.status !== "LOCKED") throw new ApiError(409, "PERIOD_NOT_LOCKED");
      const reopened = await tx.fiscalPeriod.update({ where: { id }, data: {
        status: "OPEN", reopenedById: BigInt(user.id), reopenedAt: new Date(), reopenReason: reason.trim(),
      } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "fiscal_periods", recordId: id,
        action: "PERIOD_REOPEN", newValuesJson: { name: period.name, reopenReason: reason.trim() } } });
      return reopened;
    });
    return jsonResponse(row);
  } catch (error) { return apiError(error); }
}
