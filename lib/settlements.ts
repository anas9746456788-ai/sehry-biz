import { Prisma, ChannelSettlementStatus, ChannelSettlementType, SettlementPaymentDestination } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { postJournal } from "@/lib/accounting";
import { saudiToday } from "@/lib/expiry";
import { settlementJournalLines } from "@/lib/gl-calculation";
import { salesDate, salesId } from "@/lib/sales";
import { settlementProgress, settlementTotals } from "@/lib/settlement-calc";
import { serializeForJson } from "@/lib/serialize";

const companySelect = { id: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } satisfies Prisma.CompanySelect;
const shopSelect = { id: true, nameEn: true, nameAr: true, shopCode: true } satisfies Prisma.ShopSelect;
const channelSelect = { id: true, companyId: true, nameEn: true, nameAr: true, channelType: true, isActive: true } satisfies Prisma.SalesChannelSelect;
export const settlementQueueSelect = {
  id: true, salesChannelId: true, grossAmount: true, commissionRateSnapshot: true, commissionAmount: true,
  netReceivable: true, settledAmount: true, settlementStatus: true, driverName: true, referenceNote: true,
  salesChannel: { select: channelSelect },
  dailySale: { select: { id: true, saleDate: true, companyId: true, shopId: true, company: { select: companySelect }, shop: { select: shopSelect } } },
} satisfies Prisma.DailySaleChannelBreakdownSelect;
export const settlementSelect = {
  id: true, companyId: true, shopId: true, salesChannelId: true, settlementType: true, settlementDate: true,
  grossSettledAmount: true, feeAdjustment: true, netReceivedAmount: true, paymentDestination: true,
  driverOrRefName: true, slipImageUrl: true, recordedById: true, verifiedById: true, notes: true, createdAt: true,
  company: { select: companySelect }, shop: { select: shopSelect }, salesChannel: { select: channelSelect },
  recordedBy: { select: { fullName: true } }, verifiedBy: { select: { fullName: true } },
  allocations: { select: { allocatedAmount: true, breakdown: { select: { id: true, dailySale: { select: { saleDate: true } } } } } },
} satisfies Prisma.ChannelSettlementSelect;
export type SettlementQueueRecord = Prisma.DailySaleChannelBreakdownGetPayload<{ select: typeof settlementQueueSelect }>;
export type SettlementRecord = Prisma.ChannelSettlementGetPayload<{ select: typeof settlementSelect }>;

export async function reversedChannelSaleIds(tx: Prisma.TransactionClient, companyId?: bigint) {
  const rows = await tx.$queryRaw<{ ref_id: bigint }[]>(Prisma.sql`
    SELECT source.ref_id FROM journal_entries source
    WHERE source.ref_table = 'daily_pos_sales' AND source.is_reversal = FALSE
      ${companyId ? Prisma.sql`AND source.company_id = ${companyId}` : Prisma.empty}
      AND EXISTS (SELECT 1 FROM journal_entries reversal WHERE reversal.reversed_entry_id = source.id)`);
  return rows.map((row) => row.ref_id);
}

export function parseSettlementFilters(params: URLSearchParams) {
  const id = (key: string) => params.get(key) ? salesId(params.get(key)!) : undefined;
  const from = params.get("from") ? salesDate(params.get("from")!) : undefined;
  const to = params.get("to") ? salesDate(params.get("to")!) : undefined;
  const status = params.get("status");
  if (from && to && from > to) throw new ApiError(400, "INVALID_DATE");
  if (status && !Object.values(ChannelSettlementStatus).includes(status as ChannelSettlementStatus)) throw new ApiError(400, "INVALID_FILTER");
  return { companyId: id("companyId"), shopId: id("shopId"), salesChannelId: id("channelId"),
    from, to, status: status ? status as ChannelSettlementStatus : undefined };
}

export async function settlementSummary(tx: Prisma.TransactionClient, companyId?: bigint, now = new Date()) {
  const today = saudiToday(now);
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const nextMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
  const saleScope = { ...(companyId ? { companyId } : {}), isLocked: true,
    id: { notIn: await reversedChannelSaleIds(tx, companyId) } };
  const outstanding = await tx.dailySaleChannelBreakdown.groupBy({
    by: ["salesChannelId"], where: { dailySale: saleScope },
    _sum: { netReceivable: true, settledAmount: true },
  });
  const channels = await tx.salesChannel.findMany({ where: companyId ? { companyId } : {}, select: { id: true, channelType: true } });
  const pending = (type: string) => outstanding.filter((row) => channels.find((c) => c.id === row.salesChannelId)?.channelType === type)
    .reduce((sum, row) => sum.plus(row._sum.netReceivable ?? 0).minus(row._sum.settledAmount ?? 0), new Prisma.Decimal(0)).toFixed(2);
  const [settled, commission] = await Promise.all([
    tx.channelSettlement.aggregate({ where: { ...(companyId ? { companyId } : {}), settlementDate: { gte: monthStart, lt: nextMonth } }, _sum: { netReceivedAmount: true } }),
    tx.dailySaleChannelBreakdown.aggregate({ where: { dailySale: { ...saleScope, saleDate: { gte: monthStart, lt: nextMonth } } }, _sum: { commissionAmount: true } }),
  ]);
  return { pendingCod: pending("OWN_COD"), pendingApps: pending("DELIVERY_APP"), pendingCredit: pending("CORPORATE_CREDIT"),
    settledThisMonth: (settled._sum.netReceivedAmount ?? new Prisma.Decimal(0)).toFixed(2),
    commissionsThisMonth: (commission._sum.commissionAmount ?? new Prisma.Decimal(0)).toFixed(2) };
}

function text(v: Record<string, unknown>, key: string, max: number) {
  if (v[key] === undefined || v[key] === null) return null;
  if (typeof v[key] !== "string" || v[key].length > max) throw new ApiError(400, "INVALID_INPUT");
  return v[key].trim() || null;
}
export function parseSettlement(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const v = body as Record<string, unknown>;
  if (typeof v.companyId !== "string" || typeof v.shopId !== "string" || typeof v.channelId !== "string" ||
    typeof v.settlementDate !== "string" || typeof v.settlementType !== "string" ||
    !Object.values(ChannelSettlementType).includes(v.settlementType as ChannelSettlementType) ||
    typeof v.paymentDestination !== "string" || !Object.values(SettlementPaymentDestination).includes(v.paymentDestination as SettlementPaymentDestination) ||
    !Array.isArray(v.allocations) || !v.allocations.length || v.allocations.length > 100) throw new ApiError(400, "INVALID_INPUT");
  const amount = (value: unknown) => {
    if (typeof value !== "string" || !/^\d{1,13}(?:\.\d{1,2})?$/.test(value)) throw new ApiError(400, "INVALID_SETTLEMENT_AMOUNT");
    return new Prisma.Decimal(value);
  };
  const allocations = v.allocations.map((entry: unknown) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new ApiError(400, "INVALID_INPUT");
    const a = entry as Record<string, unknown>;
    if (typeof a.breakdownId !== "string") throw new ApiError(400, "INVALID_INPUT");
    const allocatedAmount = amount(a.amount);
    if (!allocatedAmount.gt(0)) throw new ApiError(400, "INVALID_SETTLEMENT_AMOUNT");
    return { channelBreakdownId: salesId(a.breakdownId), allocatedAmount };
  });
  if (new Set(allocations.map((a) => String(a.channelBreakdownId))).size !== allocations.length) throw new ApiError(400, "INVALID_INPUT");
  const feeAdjustment = amount(v.feeAdjustment ?? "0");
  return { companyId: salesId(v.companyId), shopId: salesId(v.shopId), salesChannelId: salesId(v.channelId),
    settlementDate: salesDate(v.settlementDate), settlementType: v.settlementType as ChannelSettlementType,
    paymentDestination: v.paymentDestination as SettlementPaymentDestination, allocations, feeAdjustment,
    driverOrRefName: text(v, "driverOrRefName", 150), notes: text(v, "notes", 500) };
}

export async function recordSettlement(tx: Prisma.TransactionClient, input: ReturnType<typeof parseSettlement>, userId: bigint, slipImageUrl: string | null) {
  await tx.$queryRaw`SELECT id FROM sales_channels WHERE id = ${input.salesChannelId} FOR SHARE`;
  const channel = await tx.salesChannel.findUnique({ where: { id: input.salesChannelId }, select: channelSelect });
  if (!channel || channel.companyId !== input.companyId) throw new ApiError(400, "INVALID_REFERENCE");
  const expected = channel.channelType === "OWN_COD" ? "COD_DRIVER_HANDOVER" : channel.channelType === "DELIVERY_APP" ? "DELIVERY_APP_PAYOUT" : "CREDIT_COLLECTION";
  if (input.settlementType !== expected) throw new ApiError(400, "INVALID_SETTLEMENT_TYPE");
  const ids = input.allocations.map((a) => a.channelBreakdownId);
  await tx.$queryRaw(Prisma.sql`SELECT id FROM daily_sale_channel_breakdowns WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`);
  const rows = await tx.dailySaleChannelBreakdown.findMany({ where: { id: { in: ids } }, select: {
    id: true, settledAmount: true, netReceivable: true, salesChannelId: true, dailySale: { select: { id: true, companyId: true, shopId: true, saleDate: true, isLocked: true } },
  } });
  if (rows.length !== ids.length || rows.some((row) => row.salesChannelId !== channel.id ||
    row.dailySale.companyId !== input.companyId || row.dailySale.shopId !== input.shopId)) throw new ApiError(400, "INVALID_ALLOCATION");
  if (rows.some((row) => !row.dailySale.isLocked || row.dailySale.saleDate > input.settlementDate)) throw new ApiError(409, "SALE_NOT_VERIFIED");
  if (channel.channelType === "OWN_COD" && new Set(rows.map((row) => row.dailySale.saleDate.toISOString())).size > 1) throw new ApiError(400, "COD_SINGLE_DAY_REQUIRED");
  const journals = await tx.journalEntry.findMany({ where: { refTable: "daily_pos_sales", refId: { in: rows.map((row) => row.dailySale.id) }, isReversal: false, isLocked: true },
    select: { id: true, refId: true } });
  if (rows.some((row) => !journals.some((j) => j.refId === row.dailySale.id))) throw new ApiError(409, "SALE_NOT_VERIFIED");
  // Serialize against credit notes as well as other allocations.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM journal_entries WHERE id IN (${Prisma.join(journals.map((j) => j.id))}) ORDER BY id FOR UPDATE`);
  if (await tx.journalEntry.count({ where: { reversedEntryId: { in: journals.map((j) => j.id) } } })) throw new ApiError(409, "SALE_NOT_VERIFIED");
  let totals;
  try { totals = settlementTotals(input.allocations.map((a) => a.allocatedAmount), input.feeAdjustment); }
  catch (error) {
    if (error instanceof Error && error.message === "INVALID_SETTLEMENT_AMOUNT") throw new ApiError(400, error.message);
    throw error;
  }
  const { allocations, ...data } = input;
  const settlement = await tx.channelSettlement.create({ data: {
    ...data, ...totals, slipImageUrl, recordedById: userId, verifiedById: userId,
    allocations: { create: allocations },
  }, select: settlementSelect });
  for (const allocation of allocations) {
    const old = rows.find((row) => row.id === allocation.channelBreakdownId)!;
    let progress;
    try { progress = settlementProgress(old.netReceivable, old.settledAmount, allocation.allocatedAmount); }
    catch (error) {
      if (error instanceof Error && error.message === "OVER_SETTLEMENT") throw new ApiError(409, error.message);
      throw error;
    }
    await tx.dailySaleChannelBreakdown.update({ where: { id: old.id }, data: progress });
    await tx.auditLog.create({ data: { userId, tableName: "daily_sale_channel_breakdowns", recordId: old.id,
      action: "CHANNEL_ALLOCATED", oldValuesJson: { settledAmount: old.settledAmount.toFixed(2) },
      newValuesJson: { settledAmount: progress.settledAmount.toFixed(2), settlementStatus: progress.settlementStatus, settlementId: String(settlement.id) } } });
  }
  await postJournal(tx, { companyId: input.companyId, entryDate: input.settlementDate, refTable: "channel_settlements",
    refId: settlement.id, description: "Channel settlement", postedBy: userId,
    lines: settlementJournalLines({ ...input, ...totals, channelType: channel.channelType }) });
  await tx.auditLog.create({ data: { userId, tableName: "channel_settlements", recordId: settlement.id,
    action: "SETTLEMENT_RECORDED", newValuesJson: serializeForJson(settlement) as Prisma.InputJsonObject } });
  return settlement;
}
