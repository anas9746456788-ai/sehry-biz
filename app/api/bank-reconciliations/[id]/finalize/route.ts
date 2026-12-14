import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin } from "@/lib/api";
import { assertCompanyAccess, parseId, requireFinanceAccess } from "@/lib/auth";
import { reconciliationDifference } from "@/lib/bank-reconciliation";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404,"NOT_FOUND");
    const row = await prisma.$transaction(async (tx) => {
      const recon = await tx.bankReconciliation.findUnique({ where:{ id }, include:{ lines:true } });
      if (!recon) throw new ApiError(404,"NOT_FOUND");
      assertCompanyAccess(user,recon.companyId);
      await assertPeriodOpen(tx,recon.companyId,recon.statementToDate);
      if (recon.status === "RECONCILED") throw new ApiError(409,"RECON_ALREADY_FINAL");
      const matchedNet = recon.lines
        .filter((line) => line.matchStatus !== "UNMATCHED")
        .reduce((sum,line) => sum.plus(line.creditAmount).minus(line.debitAmount), new Prisma.Decimal(0));
      const clearedBookBalance = recon.statementOpeningBalance.plus(matchedNet);
      const difference = reconciliationDifference(recon.statementClosingBalance, clearedBookBalance);
      if (!difference.isZero()) throw new ApiError(400,"RECON_NOT_ZERO");
      const finalized = await tx.bankReconciliation.update({ where:{ id }, data:{
        bookClosingBalance:clearedBookBalance, differenceAmount:new Prisma.Decimal(0),
        status:"RECONCILED", reconciledById:BigInt(user.id), reconciledAt:new Date(),
      } });
      await tx.auditLog.create({ data:{ userId:BigInt(user.id), tableName:"bank_reconciliations", recordId:id,
        action:"BANK_RECON_FINAL", newValuesJson:{ difference:"0.00", statementClosingBalance:recon.statementClosingBalance.toFixed(2) } } });
      return finalized;
    });
    return jsonResponse(row);
  } catch (error) { return apiError(error); }
}
