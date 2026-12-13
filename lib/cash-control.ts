import { CashDepositStatus, Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { postJournal } from "@/lib/accounting";
import { branchCashInHand, isCashAmount } from "@/lib/cash-control-calc";
import { saudiToday } from "@/lib/expiry";
import { depositJournalLines } from "@/lib/gl-calculation";
import { salesDate, salesId } from "@/lib/sales";
import { reversedChannelSaleIds } from "@/lib/settlements";
import { serializeForJson } from "@/lib/serialize";

const companySelect = { id: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } satisfies Prisma.CompanySelect;
const shopSelect = { id: true, nameEn: true, nameAr: true, shopCode: true } satisfies Prisma.ShopSelect;
export const depositSelect = {
  id: true, companyId: true, shopId: true, dailySaleId: true, coveredFromDate: true, coveredToDate: true,
  depositDate: true, amount: true, bankNameOrAccount: true, referenceNo: true, depositedByName: true, slipImageUrl: true,
  status: true, rejectionReason: true, submittedById: true, verifiedById: true, verifiedAt: true, notes: true, createdAt: true,
  company: { select: companySelect }, shop: { select: shopSelect },
  submittedBy: { select: { fullName: true } }, verifiedBy: { select: { fullName: true } },
} satisfies Prisma.CashDepositSelect;
export type DepositRecord = Prisma.CashDepositGetPayload<{ select: typeof depositSelect }>;

/** Shop Manager projection: own-shop deposit facts only. */
export function managerDeposit(deposit: DepositRecord) {
  return {
    id: deposit.id, shopId: deposit.shopId, depositDate: deposit.depositDate, amount: deposit.amount,
    bankNameOrAccount: deposit.bankNameOrAccount, referenceNo: deposit.referenceNo, depositedByName: deposit.depositedByName,
    slipImageUrl: deposit.slipImageUrl, status: deposit.status, rejectionReason: deposit.rejectionReason, createdAt: deposit.createdAt,
    shop: { shopCode: deposit.shop.shopCode, nameEn: deposit.shop.nameEn, nameAr: deposit.shop.nameAr },
  };
}
export type ManagerDeposit = ReturnType<typeof managerDeposit>;

function text(v: Record<string, unknown>, key: string, max: number) {
  if (v[key] === undefined || v[key] === null) return null;
  if (typeof v[key] !== "string" || v[key].length > max) throw new ApiError(400, "INVALID_INPUT");
  return v[key].trim() || null;
}
const optionalDate = (v: Record<string, unknown>, key: string) => {
  if (v[key] === undefined || v[key] === null || v[key] === "") return null;
  if (typeof v[key] !== "string") throw new ApiError(400, "INVALID_DATE");
  return salesDate(v[key]);
};

export function parseDeposit(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const v = body as Record<string, unknown>;
  if (typeof v.shopId !== "string" || typeof v.depositDate !== "string" || typeof v.amount !== "string") throw new ApiError(400, "INVALID_INPUT");
  if (!isCashAmount(v.amount) || !new Prisma.Decimal(v.amount).gt(0)) throw new ApiError(400, "INVALID_DEPOSIT_AMOUNT");
  const bankNameOrAccount = text(v, "bankNameOrAccount", 150);
  if (!bankNameOrAccount) throw new ApiError(400, "BANK_REQUIRED");
  const coveredFromDate = optionalDate(v, "coveredFromDate"), coveredToDate = optionalDate(v, "coveredToDate");
  if (coveredFromDate && coveredToDate && coveredFromDate > coveredToDate) throw new ApiError(400, "INVALID_DATE");
  if (v.dailySaleId !== undefined && v.dailySaleId !== null && v.dailySaleId !== "" && typeof v.dailySaleId !== "string") throw new ApiError(400, "INVALID_INPUT");
  if (v.verifyNow !== undefined && typeof v.verifyNow !== "boolean") throw new ApiError(400, "INVALID_INPUT");
  return {
    shopId: salesId(v.shopId), depositDate: salesDate(v.depositDate), amount: new Prisma.Decimal(v.amount), bankNameOrAccount,
    referenceNo: text(v, "referenceNo", 100), depositedByName: text(v, "depositedByName", 150), notes: text(v, "notes", 500),
    dailySaleId: typeof v.dailySaleId === "string" && v.dailySaleId ? salesId(v.dailySaleId) : null,
    coveredFromDate, coveredToDate, verifyNow: v.verifyNow === true,
  };
}

export function parseDepositFilters(params: URLSearchParams) {
  const id = (key: string) => params.get(key) ? salesId(params.get(key)!) : undefined;
  const from = params.get("from") ? salesDate(params.get("from")!) : undefined;
  const to = params.get("to") ? salesDate(params.get("to")!) : undefined;
  const status = params.get("status");
  if (from && to && from > to) throw new ApiError(400, "INVALID_DATE");
  if (status && !Object.values(CashDepositStatus).includes(status as CashDepositStatus)) throw new ApiError(400, "INVALID_FILTER");
  return { companyId: id("companyId"), shopId: id("shopId"), from, to, status: status ? status as CashDepositStatus : undefined };
}

export function depositWhere(filters: ReturnType<typeof parseDepositFilters>): Prisma.CashDepositWhereInput {
  return {
    ...(filters.companyId ? { companyId: filters.companyId } : {}), ...(filters.shopId ? { shopId: filters.shopId } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.from || filters.to ? { depositDate: { ...(filters.from ? { gte: filters.from } : {}), ...(filters.to ? { lte: filters.to } : {}) } } : {}),
  };
}

async function audit(tx: Prisma.TransactionClient, userId: bigint, action: string, deposit: DepositRecord, old?: DepositRecord) {
  await tx.auditLog.create({ data: {
    userId, tableName: "cash_deposits", recordId: deposit.id, action,
    ...(old ? { oldValuesJson: serializeForJson(old) as Prisma.InputJsonObject } : {}),
    newValuesJson: serializeForJson(deposit) as Prisma.InputJsonObject,
  } });
}

export async function submitDeposit(tx: Prisma.TransactionClient, input: ReturnType<typeof parseDeposit>,
  user: { id: bigint; manager: boolean }, slipImageUrl: string | null) {
  if (user.manager) {
    const assigned = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM user_shop_assignments WHERE user_id = ${user.id} AND shop_id = ${input.shopId} FOR KEY SHARE`;
    if (!assigned.length) throw new ApiError(403, "ACCESS_DENIED");
    if (input.verifyNow) throw new ApiError(403, "ACCESS_DENIED");
  }
  await tx.$queryRaw`SELECT id FROM shops WHERE id = ${input.shopId} FOR SHARE`;
  const shop = await tx.shop.findUnique({ where: { id: input.shopId }, select: { companyId: true, status: true } });
  if (!shop) throw new ApiError(404, "NOT_FOUND");
  if (shop.status !== "ACTIVE") throw new ApiError(400, "INACTIVE_SHOP");
  if (input.dailySaleId) {
    const sale = await tx.dailyPosSale.findUnique({ where: { id: input.dailySaleId }, select: { shopId: true } });
    if (!sale || sale.shopId !== input.shopId) throw new ApiError(400, "INVALID_REFERENCE");
  }
  const { verifyNow, ...data } = input;
  const created = await tx.cashDeposit.create({ data: { ...data, companyId: shop.companyId, slipImageUrl, submittedById: user.id }, select: depositSelect });
  await audit(tx, user.id, "DEPOSIT_SUBMITTED", created);
  return verifyNow ? reviewDeposit(tx, created.id, { action: "VERIFY" }, user.id) : created;
}

export function parseReview(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const v = body as Record<string, unknown>;
  if (v.action !== "VERIFY" && v.action !== "REJECT") throw new ApiError(400, "INVALID_INPUT");
  const reason = text(v, "rejectionReason", 300);
  if (v.action === "REJECT" && !reason) throw new ApiError(400, "REJECTION_REASON_REQUIRED");
  return v.action === "VERIFY" ? { action: "VERIFY" as const } : { action: "REJECT" as const, rejectionReason: reason! };
}

export async function reviewDeposit(tx: Prisma.TransactionClient, id: bigint, review: ReturnType<typeof parseReview>, userId: bigint) {
  const locked = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM cash_deposits WHERE id = ${id} FOR UPDATE`;
  if (!locked.length) throw new ApiError(404, "NOT_FOUND");
  const old = await tx.cashDeposit.findUniqueOrThrow({ where: { id }, select: depositSelect });
  if (old.status !== "SUBMITTED") throw new ApiError(409, "DEPOSIT_ALREADY_REVIEWED");
  const verifiedAt = new Date();
  const updated = await tx.cashDeposit.update({ where: { id }, select: depositSelect, data: review.action === "VERIFY"
    ? { status: "VERIFIED", verifiedById: userId, verifiedAt }
    : { status: "REJECTED", verifiedById: userId, verifiedAt, rejectionReason: review.rejectionReason } });
  if (review.action === "VERIFY") {
    await postJournal(tx, { companyId: updated.companyId, entryDate: updated.depositDate, refTable: "cash_deposits", refId: updated.id,
      description: "Verified bank cash deposit", postedBy: userId, lines: depositJournalLines({ shopId: updated.shopId, amount: updated.amount }) });
  }
  await audit(tx, userId, review.action === "VERIFY" ? "DEPOSIT_VERIFIED" : "DEPOSIT_REJECTED", updated, old);
  return updated;
}

const sum = (value: Prisma.Decimal | null | undefined) => value ?? new Prisma.Decimal(0);

export async function cashControlSummary(tx: Prisma.TransactionClient, companyId?: bigint, now = new Date()) {
  const today = saudiToday(now);
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const nextMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
  const scope = companyId ? { companyId } : {};
  const saleScope = { ...scope, id: { notIn: await reversedChannelSaleIds(tx, companyId) } };
  const [shops, sales, cod, expenses, verified, pending, verifiedMonth, varianceMonth] = await Promise.all([
    tx.shop.findMany({ where: scope, select: { ...shopSelect, companyId: true, company: { select: { nameEn: true, nameAr: true } } }, orderBy: { shopCode: "asc" } }),
    tx.dailyPosSale.groupBy({ by: ["shopId"], where: saleScope, _sum: { cashAmt: true, cashVariance: true } }),
    tx.channelSettlement.groupBy({ by: ["shopId"], where: { ...scope, paymentDestination: "CASH_HAND" }, _sum: { netReceivedAmount: true } }),
    tx.companyExpense.groupBy({ by: ["shopId"], where: { ...scope, paymentMethod: "CASH", shopId: { not: null } }, _sum: { totalAmount: true } }),
    tx.cashDeposit.groupBy({ by: ["shopId"], where: { ...scope, status: "VERIFIED" }, _sum: { amount: true } }),
    tx.cashDeposit.groupBy({ by: ["shopId"], where: { ...scope, status: "SUBMITTED" }, _sum: { amount: true }, _count: { _all: true } }),
    tx.cashDeposit.aggregate({ where: { ...scope, status: "VERIFIED", depositDate: { gte: monthStart, lt: nextMonth } }, _sum: { amount: true }, _count: { _all: true } }),
    tx.dailyPosSale.aggregate({ where: { ...saleScope, saleDate: { gte: monthStart, lt: nextMonth } }, _sum: { cashVariance: true } }),
  ]);
  const rows = shops.map((shop) => {
    const s = sales.find((row) => row.shopId === shop.id), c = cod.find((row) => row.shopId === shop.id);
    const e = expenses.find((row) => row.shopId === shop.id), v = verified.find((row) => row.shopId === shop.id);
    const p = pending.find((row) => row.shopId === shop.id);
    const values = { counterCash: sum(s?._sum.cashAmt), codCashHandover: sum(c?._sum.netReceivedAmount), branchCashExpenses: sum(e?._sum.totalAmount),
      verifiedDeposits: sum(v?._sum.amount), netVariance: sum(s?._sum.cashVariance) };
    return { shop, ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.toFixed(2)])) as Record<keyof typeof values, string>,
      pendingDeposits: sum(p?._sum.amount).toFixed(2), cashAtBranch: branchCashInHand(values).toFixed(2) };
  }).filter((row) => [row.counterCash, row.codCashHandover, row.branchCashExpenses, row.verifiedDeposits, row.pendingDeposits].some((value) => value !== "0.00"));
  const total = rows.reduce((acc, row) => acc.plus(row.cashAtBranch), new Prisma.Decimal(0));
  return {
    kpis: {
      cashOnHand: total.toFixed(2),
      pendingCount: pending.reduce((acc, row) => acc + row._count._all, 0),
      pendingAmount: pending.reduce((acc, row) => acc.plus(sum(row._sum.amount)), new Prisma.Decimal(0)).toFixed(2),
      verifiedThisMonth: sum(verifiedMonth._sum.amount).toFixed(2), verifiedCountThisMonth: verifiedMonth._count._all,
      netVarianceThisMonth: sum(varianceMonth._sum.cashVariance).toFixed(2),
    },
    shops: rows,
  };
}
