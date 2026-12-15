import { connection } from "next/server";
import { Prisma } from "@prisma/client";
import { ApiError, assertSameOrigin, readJson, apiError } from "@/lib/api";
import { assertCompanyAccess, assertShopAccess, companyScopeWhere, requireFinanceAccess } from "@/lib/auth";
import { billStatus, lockCreditInvoiceRow, parseMoney, validateAllocation } from "@/lib/ap-ar";
import { postPartyPayment } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";
import { parsePendingPaymentAllocations, paymentApprovalSummary, resolveApprovalSubmission } from "@/lib/approvals";
import { validateAttachmentUrl } from "@/lib/upload-paths";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const q = new URL(request.url).searchParams;
    const direction = q.get("direction");
    if (direction && !["OUTGOING_AP","INCOMING_AR",""].includes(direction)) throw new ApiError(400, "INVALID_FILTER");
    const rows = await prisma.partyPayment.findMany({
      where: { ...companyScopeWhere(user), ...(direction ? { direction: direction as "OUTGOING_AP"|"INCOMING_AR" } : {}) },
      include: { supplier: true, customer: true, shop: true, allocations: { include: { bill: true, creditInvoice: true } } },
      orderBy: [{ paymentDate: "desc" }, { id: "desc" }],
    });
    return jsonResponse(rows, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const b = await readJson(request);
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new ApiError(400, "INVALID_INPUT");
    const body = b as Record<string, unknown>;
    const companyId = typeof body.companyId === "string" && /^[1-9]\d*$/.test(body.companyId) ? BigInt(body.companyId) : null;
    if (!companyId) throw new ApiError(400, "INVALID_COMPANY");
    assertCompanyAccess(user, companyId);
    if (body.direction !== "OUTGOING_AP" && body.direction !== "INCOMING_AR") throw new ApiError(400, "INVALID_DIRECTION");
    if (!["CASH","BANK_TRANSFER","CARD","CHEQUE"].includes(String(body.paymentMethod))) throw new ApiError(400, "INVALID_PAYMENT_METHOD");
    const shopId = typeof body.shopId === "string" && /^[1-9]\d*$/.test(body.shopId) ? BigInt(body.shopId) : null;
    await assertShopAccess(user, shopId);
    const amount = parseMoney(body.amount);
    const date = typeof body.paymentDate === "string" ? new Date(`${body.paymentDate}T00:00:00.000Z`) : null;
    if (!date || !Number.isFinite(date.getTime())) throw new ApiError(400, "INVALID_DATE");
    if (!Array.isArray(body.allocations) || body.allocations.length === 0) throw new ApiError(400, "INVALID_ALLOCATION");
    const allocations = body.allocations as Record<string, unknown>[];
    let allocationSum = new Prisma.Decimal(0);
    for (const item of allocations) {
      const allocation = parseMoney(item.allocatedAmount);
      allocationSum = allocationSum.plus(allocation);
      if (!((typeof item.billId === "string" && /^[1-9]\d*$/.test(item.billId)) ||
            (typeof item.creditInvoiceId === "string" && /^[1-9]\d*$/.test(item.creditInvoiceId)))) throw new ApiError(400, "INVALID_ALLOCATION");
    }
    if (!allocationSum.equals(amount)) throw new ApiError(400, "ALLOCATION_MISMATCH");
    const pendingAllocations = parsePendingPaymentAllocations({ allocations }, body.direction, amount);
    const receiptImageUrl = validateAttachmentUrl(body.receiptImageUrl, "party-payments", companyId);

    const result = await prisma.$transaction(async (tx) => {
      await assertPeriodOpen(tx, companyId, date);
      if (shopId) {
        const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { companyId: true, status: true } });
        if (!shop || shop.companyId !== companyId || shop.status !== "ACTIVE") throw new ApiError(400, "INVALID_SHOP");
      }
      const supplierId = typeof body.supplierId === "string" && /^[1-9]\d*$/.test(body.supplierId) ? BigInt(body.supplierId) : null;
      const customerId = typeof body.creditCustomerId === "string" && /^[1-9]\d*$/.test(body.creditCustomerId) ? BigInt(body.creditCustomerId) : null;
      if (body.direction === "OUTGOING_AP" && !supplierId) throw new ApiError(400, "INVALID_SUPPLIER");
      if (body.direction === "INCOMING_AR" && !customerId) throw new ApiError(400, "INVALID_CUSTOMER");
      if (body.direction === "OUTGOING_AP") {
        const supplier = await tx.supplier.findUnique({ where: { id: supplierId! }, select: { id: true, status: true } });
        if (!supplier || supplier.status !== "ACTIVE") throw new ApiError(400, "INVALID_SUPPLIER");
      } else {
        const customer = await tx.creditCustomer.findUnique({ where: { id: customerId! }, select: { id: true, companyId: true, isActive: true } });
        if (!customer || customer.companyId !== companyId || !customer.isActive) throw new ApiError(400, "INVALID_CUSTOMER");
      }
      const payment = await tx.partyPayment.create({ data: {
        companyId, shopId, direction: body.direction as "OUTGOING_AP"|"INCOMING_AR",
        supplierId: body.direction === "OUTGOING_AP" ? supplierId : null,
        creditCustomerId: body.direction === "INCOMING_AR" ? customerId : null,
        paymentDate: date, amount, paymentMethod: body.paymentMethod as "CASH"|"BANK_TRANSFER"|"CARD"|"CHEQUE",
        referenceNo: typeof body.referenceNo === "string" ? body.referenceNo.trim() || null : null,
        receiptImageUrl,
        notes: typeof body.notes === "string" ? body.notes.trim() || null : null,
        recordedById: BigInt(user.id),
      } });
      const approval=await resolveApprovalSubmission(tx,{
        submitterRole:user.role,companyId,shopId,module:"PARTY_PAYMENT",recordId:payment.id,amount,
        summaryText:paymentApprovalSummary(payment.id,pendingAllocations),paymentAllocations:pendingAllocations,requestedById:BigInt(user.id),
      });
      if(approval.status!== "APPROVED"){
        await tx.partyPayment.update({where:{id:payment.id},data:{approvalStatus:approval.status}});
        await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"party_payments",recordId:payment.id,action:"PAYMENT_PENDING",newValuesJson:{approvalStatus:approval.status}}});
        return payment;
      }

      for (const item of allocations) {
        const allocatedAmount = parseMoney(item.allocatedAmount);
        if (body.direction === "OUTGOING_AP") {
          if (typeof item.billId !== "string") throw new ApiError(400, "INVALID_ALLOCATION");
          const billId = BigInt(item.billId);
          const bill = await tx.purchaseBill.findUnique({ where: { id: billId }, select: { id: true, companyId: true, supplierId: true, totalAmount: true, paidAmount: true, paymentStatus: true } });
          if (!bill || bill.companyId !== companyId || bill.supplierId !== supplierId) throw new ApiError(403, "ACCESS_DENIED");
          validateAllocation(bill.totalAmount, bill.paidAmount, allocatedAmount);
          const paidAmount = bill.paidAmount.plus(allocatedAmount);
          await tx.partyPaymentAllocation.create({ data: { partyPaymentId: payment.id, billId, allocatedAmount } });
          await tx.purchaseBill.update({ where: { id: billId }, data: {
            paidAmount, balanceDue: bill.totalAmount.minus(paidAmount), paymentStatus: billStatus(paidAmount, bill.totalAmount),
          } });
        } else {
          if (typeof item.creditInvoiceId !== "string") throw new ApiError(400, "INVALID_ALLOCATION");
          const invoiceId = BigInt(item.creditInvoiceId);
          await lockCreditInvoiceRow(tx, invoiceId);
          const invoice = await tx.creditInvoice.findUnique({ where: { id: invoiceId }, select: { id: true, companyId: true, creditCustomerId: true, totalAmount: true, paidAmount: true, status: true } });
          if (!invoice || invoice.companyId !== companyId || invoice.creditCustomerId !== customerId) throw new ApiError(403, "ACCESS_DENIED");
          if (invoice.status === "DRAFT" || invoice.status === "VOID") throw new ApiError(409, "INVOICE_NOT_POSTED");
          validateAllocation(invoice.totalAmount, invoice.paidAmount, allocatedAmount);
          const paidAmount = invoice.paidAmount.plus(allocatedAmount);
          await tx.partyPaymentAllocation.create({ data: { partyPaymentId: payment.id, creditInvoiceId: invoiceId, allocatedAmount } });
          await tx.creditInvoice.update({ where: { id: invoiceId }, data: {
            paidAmount, status: paidAmount.gte(invoice.totalAmount) ? "PAID" : "PARTIAL",
          } });
        }
      }
      await postPartyPayment(tx, payment.id, BigInt(user.id));
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "party_payments", recordId: payment.id,
        action: "PAYMENT_RECORDED", newValuesJson: { direction: String(body.direction), amount: amount.toFixed(2), allocations: allocations.length } } });
      return payment;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return jsonResponse(result, { status: 201 });
  } catch (error) { return apiError(error); }
}
