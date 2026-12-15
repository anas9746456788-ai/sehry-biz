import { ApiError, assertSameOrigin, apiError } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { reverseJournal } from "@/lib/accounting";
import { assertCreditInvoiceVoidable, lockCreditInvoiceForVoid } from "@/lib/ap-ar";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404, "NOT_FOUND");
    const result = await prisma.$transaction(async (tx) => {
      const invoice = await lockCreditInvoiceForVoid(tx, id);
      await assertPeriodOpen(tx, invoice.companyId, invoice.invoiceDate);
      assertCreditInvoiceVoidable(invoice);
      const journal = await tx.journalEntry.findFirst({ where: { refTable: "credit_invoices", refId: id, isReversal: false } });
      if (journal) await reverseJournal(tx, journal.id, BigInt(user.id), new Date(), "Void corporate credit invoice");
      await tx.creditInvoice.update({ where: { id }, data: { status: "VOID" } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "credit_invoices", recordId: id, action: "INVOICE_VOID" } });
      return { voided: true };
    });
    return jsonResponse(result);
  } catch (error) { return apiError(error); }
}
