import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireFinanceAccess } from "@/lib/auth";
import { isBookSourceType } from "@/lib/bank-reconciliation";
import { lockDraftReconciliation, refreshReconciliationTotals, verifyRequestedMatch } from "@/lib/bank-reconciliation-books";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404, "NOT_FOUND");
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
    const b = body as Record<string, unknown>;
    if (typeof b.lineId !== "string" || typeof b.sourceType !== "string" || typeof b.sourceId !== "string") throw new ApiError(400, "INVALID_INPUT");
    const sourceType = b.sourceType as string, sourceId = b.sourceId as string;
    const lineId = parseId(b.lineId);
    if (!lineId) throw new ApiError(400, "INVALID_INPUT");
    if (!isBookSourceType(sourceType)) throw new ApiError(400, "INVALID_SOURCE_TYPE");
    const row = await prisma.$transaction(async (tx) => {
      const recon = await lockDraftReconciliation(tx,id,user);
      const line = recon.lines.find((item) => item.id === lineId);
      if (!line) throw new ApiError(404,"NOT_FOUND");
      await assertPeriodOpen(tx,recon.companyId,line.txnDate);
      if (line.matchStatus !== "UNMATCHED") throw new ApiError(409,"LINE_ALREADY_MATCHED");
      await verifyRequestedMatch(tx,recon,line,sourceType,sourceId);
      const updated = await tx.bankStatementLine.update({ where:{ id:lineId }, data:{
        matchStatus:"MATCHED", matchedSourceType:sourceType, matchedSourceId:sourceId,
      } });
      await refreshReconciliationTotals(tx,id);
      await tx.auditLog.create({ data:{ userId:BigInt(user.id), tableName:"bank_statement_lines", recordId:lineId,
        action:"BANK_LINE_MATCH", newValuesJson:{ sourceType, sourceId } } });
      return updated;
    });
    return jsonResponse(row);
  } catch (error) { return apiError(error); }
}
