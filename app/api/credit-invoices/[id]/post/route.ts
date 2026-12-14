import { assertSameOrigin, ApiError, apiError } from "@/lib/api";
import { assertCompanyAccess, parseId, requireFinanceAccess } from "@/lib/auth";
import { validateCreditLimit } from "@/lib/ap-ar";
import { postCreditInvoice } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { Prisma } from "@prisma/client";
import { assertPeriodOpen } from "@/lib/fiscal-period";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404, "NOT_FOUND");
    const override = (await request.json().catch(() => ({})))?.creditLimitOverride === true;
    if (override && user.role !== "FULL_ACCESS_ADMIN") throw new ApiError(403, "CREDIT_OVERRIDE_ADMIN");
    const invoice = await prisma.$transaction(async (tx) => {
      const source = await tx.creditInvoice.findUnique({ where: { id }, include: { customer: { include: { invoices: true } } } });
      if (!source) throw new ApiError(404, "NOT_FOUND");
      assertCompanyAccess(user, source.companyId);
      await assertPeriodOpen(tx, source.companyId, source.invoiceDate);
      if (source.status !== "DRAFT") throw new ApiError(409, "INVOICE_NOT_DRAFT");
      const open = source.customer.openingBalance.plus(source.customer.invoices
        .filter((item) => item.id !== source.id && ["POSTED","PARTIAL"].includes(item.status))
        .reduce((sum, item) => sum.plus(item.totalAmount.minus(item.paidAmount)), new Prisma.Decimal(0)));
      if (!validateCreditLimit(open, source.totalAmount, source.customer.creditLimit) && !override) throw new ApiError(400, "CREDIT_LIMIT_EXCEEDED");
      const posted = await tx.creditInvoice.update({ where: { id }, data: { status: "POSTED" } });
      await postCreditInvoice(tx, id, BigInt(user.id));
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "credit_invoices", recordId: id,
        action: "INVOICE_POST", newValuesJson: { creditLimitOverride: override } } });
      return posted;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return jsonResponse(invoice);
  } catch (error) { return apiError(error); }
}
