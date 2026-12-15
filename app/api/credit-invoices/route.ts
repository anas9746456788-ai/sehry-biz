import { connection } from "next/server";
import { Prisma } from "@prisma/client";
import { ApiError, assertSameOrigin, readJson, apiError } from "@/lib/api";
import { assertCompanyAccess, assertShopAccess, companyScopeWhere, requireFinanceAccess } from "@/lib/auth";
import { parseOptionalMoney, validateCreditLimit } from "@/lib/ap-ar";
import { postCreditInvoice } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";
import { validateAttachmentUrl } from "@/lib/upload-paths";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const q = new URL(request.url).searchParams;
    const status = q.get("status");
    if (status && !["DRAFT","POSTED","PARTIAL","PAID","VOID",""].includes(status)) throw new ApiError(400, "INVALID_FILTER");
    const rows = await prisma.creditInvoice.findMany({
      where: { ...companyScopeWhere(user), ...(status ? { status: status as "DRAFT"|"POSTED"|"PARTIAL"|"PAID"|"VOID" } : {}) },
      include: { customer: true, shop: true, company: true },
      orderBy: [{ invoiceDate: "desc" }, { id: "desc" }],
    });
    return jsonResponse(rows, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
    const b = body as Record<string, unknown>;
    const companyId = typeof b.companyId === "string" && /^[1-9]\d*$/.test(b.companyId) ? BigInt(b.companyId) : null;
    const shopId = typeof b.shopId === "string" && /^[1-9]\d*$/.test(b.shopId) ? BigInt(b.shopId) : null;
    const customerId = typeof b.creditCustomerId === "string" && /^[1-9]\d*$/.test(b.creditCustomerId) ? BigInt(b.creditCustomerId) : null;
    if (!companyId || !shopId || !customerId || typeof b.invoiceNo !== "string" || !b.invoiceNo.trim()) throw new ApiError(400, "INVALID_INPUT");
    const invoiceNo = b.invoiceNo.trim();
    assertCompanyAccess(user, companyId);
    await assertShopAccess(user, shopId);
    const invoiceDate = typeof b.invoiceDate === "string" ? new Date(`${b.invoiceDate}T00:00:00.000Z`) : null;
    const dueDate = typeof b.dueDate === "string" ? new Date(`${b.dueDate}T00:00:00.000Z`) : null;
    if (!invoiceDate || !dueDate || !Number.isFinite(invoiceDate.getTime()) || !Number.isFinite(dueDate.getTime()) || dueDate < invoiceDate) throw new ApiError(400, "INVALID_DATE");
    const subtotal = parseOptionalMoney(b.subtotal) ?? new Prisma.Decimal(0);
    const vatAmount = parseOptionalMoney(b.vatAmount) ?? new Prisma.Decimal(0);
    if (subtotal.lte(0)) throw new ApiError(400, "INVALID_AMOUNT");
    const totalAmount = subtotal.plus(vatAmount);
    const override = b.creditLimitOverride === true;
    if (override && user.role !== "FULL_ACCESS_ADMIN") throw new ApiError(403, "CREDIT_OVERRIDE_ADMIN");
    const attachmentUrl = validateAttachmentUrl(b.attachmentUrl, "credit-invoices", companyId);
    const result = await prisma.$transaction(async (tx) => {
      const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { id: true, companyId: true, status: true } });
      await assertPeriodOpen(tx, companyId, invoiceDate);
      if (!shop || shop.companyId !== companyId || shop.status !== "ACTIVE") throw new ApiError(400, "INVALID_SHOP");
      const customer = await tx.creditCustomer.findUnique({ where: { id: customerId }, select: {
        id: true, companyId: true, creditLimit: true, isActive: true, openingBalance: true,
        invoices: { select: { status: true, totalAmount: true, paidAmount: true } },
      } });
      if (!customer || customer.companyId !== companyId || !customer.isActive) throw new ApiError(400, "INVALID_CUSTOMER");
      const openBalance = customer.openingBalance.plus(customer.invoices
        .filter((invoice) => ["POSTED","PARTIAL","PAID"].includes(invoice.status) && invoice.status !== "PAID")
        .reduce((sum, invoice) => sum.plus(invoice.totalAmount.minus(invoice.paidAmount)), new Prisma.Decimal(0)));
      if (!validateCreditLimit(openBalance, totalAmount, customer.creditLimit) && !override) throw new ApiError(400, "CREDIT_LIMIT_EXCEEDED");
      const invoice = await tx.creditInvoice.create({ data: {
        companyId, shopId, creditCustomerId: customerId, invoiceNo, invoiceDate, dueDate,
        description: typeof b.description === "string" ? b.description.trim() || null : null,
        subtotal, vatAmount, totalAmount, paidAmount: new Prisma.Decimal(0),
        status: b.post === true ? "POSTED" : "DRAFT", attachmentUrl,
        createdById: BigInt(user.id),
      } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "credit_invoices", recordId: invoice.id,
        action: b.post === true ? "INVOICE_POST" : "INVOICE_CREATED",
        newValuesJson: { companyId: companyId.toString(), totalAmount: totalAmount.toFixed(2), creditLimitOverride: override } } });
      if (b.post === true) await postCreditInvoice(tx, invoice.id, BigInt(user.id));
      return invoice;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return jsonResponse(result, { status: 201 });
  } catch (error) { return apiError(error); }
}
