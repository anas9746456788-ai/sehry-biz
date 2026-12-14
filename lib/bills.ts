import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";
import { calculateBill } from "@/lib/bills-calc";
import { salesDate, salesId } from "@/lib/sales";
import { serializeForJson } from "@/lib/serialize";
import { decodeZatcaQr } from "@/lib/zatca-qr";

export const billSelect = {
  id: true, shopId: true, companyId: true, supplierId: true, qrRawTlv: true, billPhotoUrl: true,
  billNumber: true, billDate: true, dueDate: true, amountExclTax: true, taxAmount: true, totalAmount: true,
  paymentMethod: true, paymentStatus: true, paidAmount: true, balanceDue: true, isLocked: true, createdAt: true,
  approvalStatus: true,
  shop: { select: { shopCode: true, nameEn: true, nameAr: true } },
  supplier: { select: { nameEn: true, nameAr: true, vatTrn: true } },
  company: { select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } },
} satisfies Prisma.PurchaseBillSelect;
export type BillRecord = Prisma.PurchaseBillGetPayload<{ select: typeof billSelect }>;
export function managerBill(bill: BillRecord) {
  return { id: bill.id, shopId: bill.shopId, supplierId: bill.supplierId, billNumber: bill.billNumber,
    billDate: bill.billDate, amountExclTax: bill.amountExclTax, taxAmount: bill.taxAmount, totalAmount: bill.totalAmount,
    paymentMethod: bill.paymentMethod, paymentStatus: bill.paymentStatus, isLocked: bill.isLocked, approvalStatus: bill.approvalStatus,
    billPhotoUrl: bill.billPhotoUrl, shop: bill.shop, supplier: bill.supplier };
}
export function parseBill(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const b = body as Record<string, unknown>;
  if (typeof b.shopId !== "string" || typeof b.supplierId !== "string" || typeof b.billDate !== "string" ||
      typeof b.billNumber !== "string" || !b.billNumber.trim() || b.billNumber.trim().length > 80 ||
      typeof b.amount !== "string" || (b.basis !== "NET" && b.basis !== "GROSS") || typeof b.taxable !== "boolean" ||
      typeof b.paymentMethod !== "string" || !["CASH", "CARD", "TRANSFER", "CREDIT"].includes(b.paymentMethod) ||
      (b.qrRawTlv !== undefined && (typeof b.qrRawTlv !== "string" || b.qrRawTlv.length > 4096))) throw new ApiError(400, "INVALID_INPUT");
  let totals;
  try { totals = calculateBill(b.amount, b.basis, b.taxable); }
  catch (error) { if (error instanceof Error && error.message === "INVALID_BILL_AMOUNT") throw new ApiError(400, error.message); throw error; }
  return { shopId: salesId(b.shopId), supplierId: salesId(b.supplierId), billDate: salesDate(b.billDate),
    billNumber: b.billNumber.trim(), paymentMethod: b.paymentMethod, qrRawTlv: typeof b.qrRawTlv === "string" && b.qrRawTlv ? b.qrRawTlv : null, totals };
}
export function billData(input: ReturnType<typeof parseBill>) {
  const credit = input.paymentMethod === "CREDIT";
  return { shopId: input.shopId, supplierId: input.supplierId, billDate: input.billDate, billNumber: input.billNumber,
    paymentMethod: input.paymentMethod, qrRawTlv: input.qrRawTlv, amountExclTax: input.totals.net, taxAmount: input.totals.tax,
    totalAmount: input.totals.gross, paidAmount: credit ? "0" : input.totals.gross, balanceDue: credit ? input.totals.gross : "0",
    paymentStatus: credit ? ("UNPAID" as const) : ("PAID" as const) };
}
export async function assertBillSupplier(tx: Prisma.TransactionClient, input: ReturnType<typeof parseBill>) {
  const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId }, select: { status: true, vatTrn: true } });
  if (!supplier || supplier.status !== "ACTIVE") throw new ApiError(400, "INVALID_SUPPLIER");
  if (input.qrRawTlv) {
    let invoice;
    try { invoice = decodeZatcaQr(input.qrRawTlv); }
    catch { throw new ApiError(400, "INVALID_QR"); }
    if (invoice.vatNumber !== supplier.vatTrn || invoice.timestamp.slice(0, 10) !== input.billDate.toISOString().slice(0, 10) ||
        calculateBill(invoice.total, "GROSS", false).gross !== input.totals.gross ||
        calculateBill(invoice.vat, "GROSS", false).gross !== input.totals.tax) throw new ApiError(400, "QR_MISMATCH");
  }
}
export async function auditBill(tx: Prisma.TransactionClient, userId: bigint, action: string, bill: BillRecord, old?: BillRecord) {
  await tx.auditLog.create({ data: { userId, tableName: "purchase_bills", recordId: bill.id, action,
    ...(old ? { oldValuesJson: serializeForJson(old) as Prisma.InputJsonObject } : {}),
    newValuesJson: serializeForJson(bill) as Prisma.InputJsonObject } });
}
export function billError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return Response.json({ error: "DUPLICATE_BILL" }, { status: 409 });
  return apiError(error);
}
