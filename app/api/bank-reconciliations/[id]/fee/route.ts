import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, parseId, requireFinanceAccess } from "@/lib/auth";
import { assertPeriodOpen } from "@/lib/fiscal-period";
import { postJournal } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404,"NOT_FOUND");
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400,"INVALID_INPUT");
    const b = body as Record<string,unknown>;
    if (typeof b.lineId !== "string" || (typeof b.amount !== "string" && typeof b.amount !== "number")) throw new ApiError(400,"INVALID_INPUT");
    const lineId = parseId(b.lineId);
    if (!lineId) throw new ApiError(400,"INVALID_INPUT");
    const amount = new Prisma.Decimal(b.amount);
    if (!amount.isFinite() || amount.lte(0) || !amount.equals(amount.toDecimalPlaces(2))) throw new ApiError(400,"INVALID_AMOUNT");
    const row = await prisma.$transaction(async (tx) => {
      const recon = await tx.bankReconciliation.findUnique({ where:{ id }, include:{ bankAccount:true } });
      if (!recon) throw new ApiError(404,"NOT_FOUND");
      assertCompanyAccess(user,recon.companyId);
      if (recon.status !== "DRAFT") throw new ApiError(409,"RECON_LOCKED");
      await assertPeriodOpen(tx,recon.companyId,recon.statementToDate);
      const line = await tx.bankStatementLine.findUnique({ where:{ id:lineId } });
      if (!line || line.reconciliationId !== id) throw new ApiError(404,"NOT_FOUND");
      if (line.matchStatus !== "UNMATCHED") throw new ApiError(409,"LINE_ALREADY_MATCHED");
      if (!line.debitAmount.isZero() || !line.creditAmount.isZero()) throw new ApiError(400,"LINE_NOT_EMPTY");
      const bankAccountId = recon.bankAccount.glAccountId;
      if (!bankAccountId) throw new ApiError(409,"BANK_GL_REQUIRED");
      const adjusted = await tx.bankStatementLine.update({ where:{ id:lineId }, data:{
        debitAmount:amount, matchStatus:"ADJUSTED",
        matchedSourceType:"BANK_FEE_ADJUSTMENT", matchedSourceId:`fee-${lineId}`,
        notes:typeof b.notes==="string"?b.notes.trim().slice(0,500)||null:null,
      } });
      const journal = await postJournal(tx,{
        companyId:recon.companyId, entryDate:line.txnDate, refTable:"bank_statement_lines", refId:lineId,
        description:"Bank fee adjustment", postedBy:BigInt(user.id),
        lines:[
          { accountCode:"6080", debit:amount, credit:new Prisma.Decimal(0), shopId:null, narration:"Bank charges expense" },
          { accountCode:(await tx.chartOfAccount.findUniqueOrThrow({ where:{ id:bankAccountId } })).accountCode,
            debit:new Prisma.Decimal(0), credit:amount, shopId:null, narration:"Bank account adjustment" },
        ],
      });
      await tx.bankStatementLine.update({ where:{ id:lineId }, data:{ matchedJournalLineId:journal.id.toString() } });
      const reconLive=await tx.bankReconciliation.findUniqueOrThrow({where:{id},include:{lines:true}});
      const matchedNet=reconLive.lines.filter((item)=>item.matchStatus!=="UNMATCHED").reduce((sum,item)=>sum.plus(item.creditAmount).minus(item.debitAmount),new Prisma.Decimal(0));
      const cleared=reconLive.statementOpeningBalance.plus(matchedNet);
      await tx.bankReconciliation.update({where:{id},data:{bookClosingBalance:cleared,differenceAmount:reconLive.statementClosingBalance.minus(cleared)}});
      await tx.auditLog.create({ data:{ userId:BigInt(user.id), tableName:"bank_statement_lines", recordId:lineId,
        action:"BANK_FEE_ADJUST", newValuesJson:{ amount:amount.toFixed(2), journalId:journal.id.toString() } } });
      return adjusted;
    });
    return jsonResponse(row);
  } catch (error) { return apiError(error); }
}
