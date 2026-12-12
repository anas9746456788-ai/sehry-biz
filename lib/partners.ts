import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { isOptionalDigits } from "@/lib/input-format";
import { salesDate, salesId } from "@/lib/sales";
import { serializeForJson } from "@/lib/serialize";

export const partnerSelect = {
  id: true, partnerCode: true, nameEn: true, nameAr: true, nationalIdNo: true, phoneCode: true,
  phone: true, email: true, address: true, bankId: true, bankIban: true, status: true, notes: true,
  createdAt: true, bank: { select: { nameEn: true, nameAr: true } },
} satisfies Prisma.PartnerSelect;

export const linkSelect = {
  id: true, partnerId: true, shopId: true, settlementType: true, monthlyFixedAmount: true, isActive: true,
  shop: { select: { shopCode: true, nameEn: true, nameAr: true, companyId: true, settlementType: true,
    company: { select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } } } },
} satisfies Prisma.PartnerShopLinkSelect;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError(400, "INVALID_INPUT");
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number, required = false): string | null {
  if (value === undefined || value === null || value === "") {
    if (required) throw new ApiError(400, "INVALID_INPUT");
    return null;
  }
  if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) throw new ApiError(400, "INVALID_INPUT");
  return value.trim() || null;
}
export function partnerMoney(value: unknown, positive = false): Prisma.Decimal {
  if (typeof value !== "string" || !/^\d{1,13}(?:\.\d{1,2})?$/.test(value)) throw new ApiError(400, "INVALID_AMOUNT");
  const amount = new Prisma.Decimal(value);
  if (positive && amount.lte(0)) throw new ApiError(400, "INVALID_AMOUNT");
  return amount;
}
export function parsePartner(body: unknown) {
  const b = object(body);
  const nameEn = text(b.nameEn, 200, true)!, nameAr = text(b.nameAr, 200, true)!;
  const phone = text(b.phone, 10, true)!, nationalIdNo = text(b.nationalIdNo, 10);
  if (!/^05\d{8}$/.test(phone) || !isOptionalDigits(nationalIdNo, 10) || (nationalIdNo && nationalIdNo.length !== 10)) throw new ApiError(400, "INVALID_PHONE_OR_ID");
  const status = text(b.status, 20, true)!;
  if (!["ACTIVE", "INACTIVE"].includes(status)) throw new ApiError(400, "INVALID_STATUS");
  const email = text(b.email, 150), bankIban = text(b.bankIban, 34)?.toUpperCase() ?? null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "INVALID_EMAIL");
  if (bankIban && !/^SA\d{22}$/.test(bankIban)) throw new ApiError(400, "INVALID_IBAN");
  return { nameEn, nameAr, nationalIdNo, phone, phoneCode: "+966", email, address: text(b.address, 2000),
    bankId: b.bankId ? salesId(String(b.bankId)) : null, bankIban, status, notes: text(b.notes, 2000) };
}
export function parseLink(body: unknown) {
  const b = object(body), shopId = typeof b.shopId === "string" ? salesId(b.shopId) : null;
  if (!shopId || !["FIXED_PAYOUT", "VARIABLE_ASSET_RECEIPT"].includes(String(b.settlementType)) || typeof b.isActive !== "boolean") throw new ApiError(400, "INVALID_INPUT");
  const settlementType = String(b.settlementType);
  const monthlyFixedAmount = partnerMoney(b.monthlyFixedAmount);
  if (settlementType === "FIXED_PAYOUT" && monthlyFixedAmount.lte(0)) throw new ApiError(400, "INVALID_AMOUNT");
  if (settlementType === "VARIABLE_ASSET_RECEIPT" && !monthlyFixedAmount.isZero()) throw new ApiError(400, "INVALID_AMOUNT");
  return { shopId, settlementType, monthlyFixedAmount, isActive: b.isActive };
}
export function parsePartnerTransaction(body: unknown) {
  const b = object(body);
  if (typeof b.shopId !== "string" || typeof b.txnMonth !== "string" || typeof b.txnDate !== "string" ||
      typeof b.txnType !== "string" || !["FIXED_PAYOUT", "VARIABLE_ASSET_RECEIPT"].includes(b.txnType) ||
      typeof b.paymentMethod !== "string" || !["CASH", "CARD", "TRANSFER"].includes(b.paymentMethod) ||
      !/^\d{4}-\d{2}$/.test(b.txnMonth)) throw new ApiError(400, "INVALID_INPUT");
  return { shopId: salesId(b.shopId), txnType: b.txnType, txnMonth: salesDate(`${b.txnMonth}-01`),
    txnDate: salesDate(b.txnDate), amount: partnerMoney(b.amount, true), paymentMethod: b.paymentMethod,
    refNo: text(b.refNo, 100), remarks: text(b.remarks, 2000) };
}
export async function nextPartnerCode(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`LOCK TABLE partners IN SHARE ROW EXCLUSIVE MODE`;
  const rows = await tx.$queryRaw<{ max_code: string }[]>`SELECT COALESCE(MAX(SUBSTRING(partner_code FROM 5)::bigint), 0)::text AS max_code FROM partners WHERE partner_code ~ '^PRT-[0-9]{4,16}$'`;
  const next = BigInt(rows[0].max_code) + BigInt(1);
  if (next > BigInt("9999999999999999")) throw new ApiError(409, "CODE_EXHAUSTED");
  return `PRT-${next.toString().padStart(4, "0")}`;
}
export async function partnerAudit(tx: Prisma.TransactionClient, userId: bigint, tableName: string, recordId: bigint, action: string, value: unknown, old?: unknown) {
  await tx.auditLog.create({ data: { userId, tableName, recordId, action,
    ...(old === undefined ? {} : { oldValuesJson: serializeForJson(old) as Prisma.InputJsonObject }),
    newValuesJson: serializeForJson(value) as Prisma.InputJsonObject } });
}
export function partnerScope(value: string | null) {
  if (!value || value === "all") return null;
  if (value === "slot1") return 1;
  if (value === "slot2") return 2;
  throw new ApiError(400, "INVALID_SCOPE");
}
