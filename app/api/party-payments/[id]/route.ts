import { ApiError, assertSameOrigin, apiError } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { reverseJournal } from "@/lib/accounting";
import { billStatus } from "@/lib/ap-ar";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404, "NOT_FOUND");
    await prisma.$transaction(async (tx) => {
      const payment = await tx.partyPayment.findUnique({ where: { id }, include: { allocations: true } });
      if (!payment) throw new ApiError(404, "NOT_FOUND");
      await assertPeriodOpen(tx, payment.companyId, payment.paymentDate);
      for (const allocation of payment.allocations) {
        if (allocation.billId) {
          const bill = await tx.purchaseBill.findUniqueOrThrow({ where: { id: allocation.billId } });
          const paidAmount = bill.paidAmount.minus(allocation.allocatedAmount);
          await tx.purchaseBill.update({ where: { id: bill.id }, data: {
            paidAmount, balanceDue: bill.totalAmount.minus(paidAmount), paymentStatus: billStatus(paidAmount, bill.totalAmount),
          } });
        }
        if (allocation.creditInvoiceId) {
          const invoice = await tx.creditInvoice.findUniqueOrThrow({ where: { id: allocation.creditInvoiceId } });
          const paidAmount = invoice.paidAmount.minus(allocation.allocatedAmount);
          await tx.creditInvoice.update({ where: { id: invoice.id }, data: {
            paidAmount, status: paidAmount.gte(invoice.totalAmount) ? "PAID" : paidAmount.gt(0) ? "PARTIAL" : "POSTED",
          } });
        }
      }
      const journal = await tx.journalEntry.findFirst({ where: { refTable: "party_payments", refId: id, isReversal: false } });
      if (journal) await reverseJournal(tx, journal.id, BigInt(user.id), new Date(), "Reverse party payment");
      await tx.partyPayment.delete({ where: { id } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "party_payments", recordId: id, action: "PAYMENT_DELETED" } });
    });
    return jsonResponse({ deleted: true });
  } catch (error) { return apiError(error); }
}
