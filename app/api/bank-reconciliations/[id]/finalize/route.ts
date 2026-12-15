import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin } from "@/lib/api";
import { parseId, requireFinanceAccess } from "@/lib/auth";
import { lockDraftReconciliation, verifyReconciliationForFinalize } from "@/lib/bank-reconciliation-books";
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
      const recon = await lockDraftReconciliation(tx, id, user);
      await assertPeriodOpen(tx,recon.companyId,recon.statementToDate);
      const clearedBookBalance = await verifyReconciliationForFinalize(tx, recon);
      const finalized = await tx.bankReconciliation.update({ where:{ id }, data:{
        bookClosingBalance:clearedBookBalance, differenceAmount:new Prisma.Decimal(0),
        status:"RECONCILED", reconciledById:BigInt(user.id), reconciledAt:new Date(),
      } });
      await tx.auditLog.create({ data:{ userId:BigInt(user.id), tableName:"bank_reconciliations", recordId:id,
        action:"BANK_RECON_FINAL", newValuesJson:{ difference:"0.00", statementClosingBalance:recon.statementClosingBalance.toFixed(2) } } });
      return finalized;
    }, { timeout: 30_000 });
    return jsonResponse(row);
  } catch (error) { return apiError(error); }
}
