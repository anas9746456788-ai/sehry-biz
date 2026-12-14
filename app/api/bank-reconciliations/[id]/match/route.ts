import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, parseId, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";
import { Prisma } from "@prisma/client";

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
    const row = await prisma.$transaction(async (tx) => {
      const recon = await tx.bankReconciliation.findUnique({ where:{ id }, select:{ companyId:true,status:true } });
      if (!recon) throw new ApiError(404,"NOT_FOUND");
      assertCompanyAccess(user,recon.companyId);
      if (recon.status !== "DRAFT") throw new ApiError(409,"RECON_LOCKED");
      const line = await tx.bankStatementLine.findUnique({ where:{ id:lineId }, select:{ id:true,reconciliationId:true,matchStatus:true,txnDate:true } });
      if (!line || line.reconciliationId !== id) throw new ApiError(404,"NOT_FOUND");
      await assertPeriodOpen(tx,recon.companyId,line.txnDate);
      if (line.matchStatus !== "UNMATCHED") throw new ApiError(409,"LINE_ALREADY_MATCHED");
      const duplicate = await tx.bankStatementLine.findFirst({ where:{ reconciliationId:id, matchedSourceType:sourceType, matchedSourceId:sourceId, matchStatus:{ in:["MATCHED","ADJUSTED"] } }, select:{ id:true } });
      if (duplicate) throw new ApiError(409,"SOURCE_ALREADY_MATCHED");
      const updated = await tx.bankStatementLine.update({ where:{ id:lineId }, data:{
        matchStatus:"MATCHED", matchedSourceType:sourceType.slice(0,30), matchedSourceId:sourceId.slice(0,60),
      } });
      const reconLive=await tx.bankReconciliation.findUniqueOrThrow({where:{id},include:{lines:true}});
      const matchedNet=reconLive.lines.filter((item)=>item.matchStatus!=="UNMATCHED").reduce((sum,item)=>sum.plus(item.creditAmount).minus(item.debitAmount),new Prisma.Decimal(0));
      const cleared=reconLive.statementOpeningBalance.plus(matchedNet);
      await tx.bankReconciliation.update({where:{id},data:{bookClosingBalance:cleared,differenceAmount:reconLive.statementClosingBalance.minus(cleared)}});
      await tx.auditLog.create({ data:{ userId:BigInt(user.id), tableName:"bank_statement_lines", recordId:lineId,
        action:"BANK_LINE_MATCH", newValuesJson:{ sourceType, sourceId } } });
      return updated;
    });
    return jsonResponse(row);
  } catch (error) { return apiError(error); }
}
