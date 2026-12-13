import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";
import { parseId } from "@/lib/auth";
import { calculateCashVariance, cashVarianceStatus, expectedCash, isCashAmount, varianceNoteRequired } from "@/lib/cash-control-calc";
import { calculateSales, salesCardTypes, type SalesAmounts } from "@/lib/sales-calc";
import { serializeForJson } from "@/lib/serialize";

export const channelBreakdownSelect = {
  id: true, salesChannelId: true, grossAmount: true, commissionRateSnapshot: true, commissionAmount: true, netReceivable: true,
  settledAmount: true, settlementStatus: true, driverName: true, referenceNote: true,
  salesChannel: { select: { nameEn: true, nameAr: true, channelType: true } },
} satisfies Prisma.DailySaleChannelBreakdownSelect;

export const salesSelect = {
  id: true, shopId: true, companyId: true, saleDate: true, cashAmt: true,
  madaGross: true, madaRatePct: true, visaGross: true, visaRatePct: true,
  mcGross: true, mcRatePct: true, amexGross: true, amexRatePct: true,
  otherCardGross: true, otherRatePct: true, totalGross: true, outputVat: true,
  totalMdrFee: true, mdrInputVat: true, netSettlement: true, zReportPdfUrl: true,
  actualCashCounted: true, cashVariance: true, varianceNote: true,
  isLocked: true, postedBy: true, createdAt: true,
  channelGross: true, channelCommission: true, channelBreakdowns: { select: channelBreakdownSelect },
  shop: { select: { shopCode: true, nameEn: true, nameAr: true, settlementType: true } },
  company: { select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } },
} satisfies Prisma.DailyPosSaleSelect;
export type SaleRecord = Prisma.DailyPosSaleGetPayload<{ select: typeof salesSelect }>;
export function managerSale(sale: SaleRecord) {
  return {
    id: sale.id, shopId: sale.shopId, saleDate: sale.saleDate, cashAmt: sale.cashAmt,
    madaGross: sale.madaGross, visaGross: sale.visaGross, mcGross: sale.mcGross,
    amexGross: sale.amexGross, otherCardGross: sale.otherCardGross,
    totalGross: sale.totalGross, zReportPdfUrl: sale.zReportPdfUrl, isLocked: sale.isLocked,
    actualCashCounted: sale.actualCashCounted, cashVariance: sale.cashVariance, varianceNote: sale.varianceNote,
    ...(sale.channelBreakdowns.length ? { channels: sale.channelBreakdowns.map((item) => ({ salesChannelId: item.salesChannelId, grossAmount: item.grossAmount,
      driverName: item.driverName, referenceNote: item.referenceNote,
      salesChannel: { nameEn: item.salesChannel.nameEn, nameAr: item.salesChannel.nameAr, channelType: item.salesChannel.channelType } })) } : {}),
    shop: { shopCode: sale.shop.shopCode, nameEn: sale.shop.nameEn, nameAr: sale.shop.nameAr },
  };
}
export type ManagerSale = ReturnType<typeof managerSale>;

export function salesDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiError(400, "INVALID_DATE");
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new ApiError(400, "INVALID_DATE");
  return date;
}

export function salesId(value: string) {
  const id = parseId(value);
  if (!id) throw new ApiError(400, "INVALID_REFERENCE");
  return id;
}

export function parseSale(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const value = body as Record<string, unknown>;
  if (typeof value.shopId !== "string" || typeof value.saleDate !== "string" ||
      typeof value.cash !== "string" || !value.cards || typeof value.cards !== "object" || Array.isArray(value.cards)) {
    throw new ApiError(400, "INVALID_INPUT");
  }
  const cards = value.cards as Record<string, unknown>;
  if (Object.keys(cards).some((key) => !salesCardTypes.some((type) => type === key))) throw new ApiError(400, "INVALID_INPUT");
  const parsed = {} as Record<(typeof salesCardTypes)[number], string>;
  for (const type of salesCardTypes) {
    const item = cards[type];
    if (item === undefined) { parsed[type] = "0"; continue; }
    const amount = typeof item === "string" ? item : item && typeof item === "object" && !Array.isArray(item)
      ? (item as Record<string, unknown>).amount : null;
    if (typeof amount !== "string") throw new ApiError(400, "INVALID_INPUT");
    parsed[type] = amount;
  }
  if (value.channels !== undefined && (!Array.isArray(value.channels) || value.channels.length > 50)) throw new ApiError(400, "INVALID_INPUT");
  const channels = ((value.channels as unknown[] | undefined) ?? []).map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new ApiError(400, "INVALID_INPUT");
    const item = entry as Record<string, unknown>;
    if (typeof item.channelId !== "string" || typeof item.amount !== "string" ||
      (item.driverName !== undefined && item.driverName !== null && typeof item.driverName !== "string") ||
      (item.referenceNote !== undefined && item.referenceNote !== null && typeof item.referenceNote !== "string")) throw new ApiError(400, "INVALID_INPUT");
    const driverName = typeof item.driverName === "string" ? item.driverName.trim() : "";
    const referenceNote = typeof item.referenceNote === "string" ? item.referenceNote.trim() : "";
    if (driverName.length > 150 || referenceNote.length > 300) throw new ApiError(400, "INVALID_INPUT");
    return { channelId: salesId(item.channelId), amount: item.amount, driverName: driverName || null, referenceNote: referenceNote || null };
  });
  if (new Set(channels.map((item) => item.channelId.toString())).size !== channels.length) throw new ApiError(400, "INVALID_INPUT");
  let actualCashCounted: string | null | undefined;
  if (value.actualCashCounted === undefined) actualCashCounted = undefined;
  else if (value.actualCashCounted === null || value.actualCashCounted === "") actualCashCounted = null;
  else if (typeof value.actualCashCounted === "string" && isCashAmount(value.actualCashCounted)) actualCashCounted = value.actualCashCounted;
  else throw new ApiError(400, "INVALID_CASH_COUNT");
  if (value.varianceNote !== undefined && value.varianceNote !== null && typeof value.varianceNote !== "string") throw new ApiError(400, "INVALID_INPUT");
  const note = typeof value.varianceNote === "string" ? value.varianceNote.trim() : value.varianceNote === null ? null : undefined;
  if (note && note.length > 300) throw new ApiError(400, "INVALID_INPUT");
  return { shopId: salesId(value.shopId), saleDate: salesDate(value.saleDate), cash: value.cash, cards: parsed, channels,
    actualCashCounted, varianceNote: note === undefined ? undefined : note || null };
}

export async function branchCashExpenseTotal(tx: Prisma.TransactionClient, shopId: bigint, date: Date) {
  const result = await tx.companyExpense.aggregate({ where: { shopId, paymentMethod: "CASH", expenseDate: date }, _sum: { totalAmount: true } });
  return result._sum.totalAmount ?? new Prisma.Decimal(0);
}

/** Server-side cash count snapshot. Omitted fields keep the previous values (legacy edits stay untouched). */
export async function cashCountData(tx: Prisma.TransactionClient, input: ReturnType<typeof parseSale>,
  previous?: { actualCashCounted: Prisma.Decimal | null; varianceNote: string | null }) {
  const actual = input.actualCashCounted === undefined ? previous?.actualCashCounted?.toFixed(2) ?? null : input.actualCashCounted;
  const note = input.varianceNote === undefined ? previous?.varianceNote ?? null : input.varianceNote;
  if (actual === null) return { actualCashCounted: null, cashVariance: null, varianceNote: null };
  const expected = expectedCash(input.cash, await branchCashExpenseTotal(tx, input.shopId, input.saleDate));
  const { variance } = calculateCashVariance(actual, expected);
  if (varianceNoteRequired(variance) && !note) throw new ApiError(400, "VARIANCE_NOTE_REQUIRED");
  return { actualCashCounted: actual, cashVariance: variance, varianceNote: note };
}

export type ActiveSalesChannel = { id: bigint; commissionPercent: Prisma.Decimal };

export async function activeSalesChannels(tx: Prisma.TransactionClient, companyId: bigint) {
  return tx.salesChannel.findMany({
    where: { companyId, isActive: true },
    select: { id: true, nameEn: true, nameAr: true, channelType: true, commissionPercent: true, settlementDays: true },
    orderBy: [{ channelType: "asc" }, { nameEn: "asc" }],
  });
}

export async function latestSalesRates(tx: Prisma.TransactionClient, companyId: bigint, date: Date) {
  const rates = await tx.cardMdrRate.findMany({
    where: { companyId, effectiveFrom: { lte: date }, cardType: { in: [...salesCardTypes] } },
    orderBy: [{ effectiveFrom: "desc" }, { id: "desc" }],
  });
  return salesCardTypes.flatMap((type) => {
    const rate = rates.find((entry) => entry.cardType === type);
    return rate ? [{ type, ratePct: rate.defaultRatePct.toFixed(3), vatPct: rate.vatPct.toFixed(2) }] : [];
  });
}

export async function calculateSale(tx: Prisma.TransactionClient, companyId: bigint, sale: ReturnType<typeof parseSale>) {
  const rates = await latestSalesRates(tx, companyId, sale.saleDate);
  if (sale.channels.length) await tx.$queryRaw`SELECT id FROM sales_channels WHERE company_id = ${companyId} AND is_active = TRUE ORDER BY id FOR SHARE`;
  const channels = sale.channels.length ? await activeSalesChannels(tx, companyId) : [];
  return calculateSaleWithRates(sale, rates, channels);
}

export function calculateSaleWithRates(sale: ReturnType<typeof parseSale>, rates: Awaited<ReturnType<typeof latestSalesRates>>, activeChannels: ActiveSalesChannel[] = []) {
  const cards = {} as SalesAmounts["cards"];
  for (const type of salesCardTypes) {
    const rate = rates.find((entry) => entry.type === type);
    const amount = sale.cards[type];
    if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(amount)) throw new ApiError(400, "INVALID_SALES_AMOUNT");
    if (new Prisma.Decimal(amount).greaterThan(0) && !rate) throw new ApiError(400, "CARD_NOT_CONFIGURED");
    if (new Prisma.Decimal(amount).greaterThan(0) && rate && !new Prisma.Decimal(rate.vatPct).equals(15)) {
      throw new ApiError(409, "UNSUPPORTED_MDR_VAT");
    }
    cards[type] = { amount, ratePct: rate?.ratePct ?? "0", vatPct: "15" };
  }
  const channelLines: (ReturnType<typeof parseSale>["channels"][number] & { commissionPct: string })[] = [];
  for (const item of sale.channels) {
    if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(item.amount)) throw new ApiError(400, "INVALID_SALES_AMOUNT");
    if (!new Prisma.Decimal(item.amount).greaterThan(0)) continue;
    const channel = activeChannels.find((entry) => entry.id === item.channelId);
    if (!channel) throw new ApiError(400, "CHANNEL_NOT_AVAILABLE");
    channelLines.push({ ...item, commissionPct: channel.commissionPercent.toFixed(2) });
  }
  const input = { cash: sale.cash, cards, channels: channelLines.map((item) => ({ channelId: item.channelId.toString(), amount: item.amount, commissionPct: item.commissionPct })) };
  let calculated;
  try { calculated = calculateSales(input); }
  catch (error) {
    if (error instanceof Error && ["INVALID_SALES_AMOUNT", "INVALID_SALES_RATE"].includes(error.message)) throw new ApiError(400, error.message);
    throw error;
  }
  const limit = new Prisma.Decimal("9999999999999.99");
  if ([calculated.totalGross, calculated.outputVat, calculated.totalMdrFee, calculated.mdrInputVat, calculated.netSettlement, calculated.channelGross]
    .some((number) => new Prisma.Decimal(number).abs().greaterThan(limit))) throw new ApiError(400, "INVALID_SALES_AMOUNT");
  const breakdowns = calculated.channels.map((line, index) => ({
    salesChannelId: channelLines[index].channelId, grossAmount: line.gross, commissionRateSnapshot: line.commissionPct,
    commissionAmount: line.commission, netReceivable: line.netReceivable,
    driverName: channelLines[index].driverName, referenceNote: channelLines[index].referenceNote,
  }));
  return { ...sale, input, calculated, breakdowns };
}

export async function replaceChannelBreakdowns(tx: Prisma.TransactionClient, saleId: bigint, sale: Awaited<ReturnType<typeof calculateSale>>) {
  await tx.dailySaleChannelBreakdown.deleteMany({ where: { dailySaleId: saleId } });
  if (sale.breakdowns.length) await tx.dailySaleChannelBreakdown.createMany({ data: sale.breakdowns.map((item) => ({
    ...item, dailySaleId: saleId, settlementStatus: new Prisma.Decimal(item.netReceivable).isZero() ? "SETTLED" : "PENDING",
  })) });
}

export function saleData(sale: Awaited<ReturnType<typeof calculateSale>>) {
  const c = sale.input.cards, totals = sale.calculated;
  return {
    shopId: sale.shopId, saleDate: sale.saleDate, cashAmt: sale.input.cash,
    madaGross: c.MADA.amount, madaRatePct: c.MADA.ratePct, visaGross: c.VISA.amount, visaRatePct: c.VISA.ratePct,
    mcGross: c.MASTERCARD.amount, mcRatePct: c.MASTERCARD.ratePct, amexGross: c.AMEX.amount, amexRatePct: c.AMEX.ratePct,
    otherCardGross: c.OTHER.amount, otherRatePct: c.OTHER.ratePct, totalGross: totals.totalGross,
    outputVat: totals.outputVat, totalMdrFee: totals.totalMdrFee, mdrInputVat: totals.mdrInputVat, netSettlement: totals.netSettlement,
    channelGross: totals.channelGross, channelCommission: totals.channelCommission,
  };
}

export function saleBreakdown(sale: SaleRecord) {
  return calculateSales({ cash: sale.cashAmt.toFixed(2), channels: sale.channelBreakdowns.map((item) => ({
    channelId: item.salesChannelId.toString(), amount: item.grossAmount.toFixed(2), commissionPct: item.commissionRateSnapshot.toFixed(2),
  })), cards: {
    MADA: { amount: sale.madaGross.toFixed(2), ratePct: sale.madaRatePct.toFixed(3), vatPct: "15" },
    VISA: { amount: sale.visaGross.toFixed(2), ratePct: sale.visaRatePct.toFixed(3), vatPct: "15" },
    MASTERCARD: { amount: sale.mcGross.toFixed(2), ratePct: sale.mcRatePct.toFixed(3), vatPct: "15" },
    AMEX: { amount: sale.amexGross.toFixed(2), ratePct: sale.amexRatePct.toFixed(3), vatPct: "15" },
    OTHER: { amount: sale.otherCardGross.toFixed(2), ratePct: sale.otherRatePct.toFixed(3), vatPct: "15" },
  } });
}

export async function assertSalesShop(tx: Prisma.TransactionClient, shopId: bigint, userId: bigint, manager: boolean) {
  if (manager) {
    const assignments = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM user_shop_assignments WHERE user_id = ${userId} AND shop_id = ${shopId} FOR KEY SHARE`;
    if (!assignments.length) throw new ApiError(403, "ACCESS_DENIED");
  }
  await tx.$queryRaw`SELECT id FROM shops WHERE id = ${shopId} FOR SHARE`;
  const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { companyId: true, status: true } });
  if (!shop) throw new ApiError(404, "NOT_FOUND");
  return shop;
}

export async function auditSale(tx: Prisma.TransactionClient, userId: bigint, action: string, sale: SaleRecord, old?: SaleRecord) {
  await tx.auditLog.create({ data: {
    userId, tableName: "daily_pos_sales", recordId: sale.id, action,
    ...(old ? { oldValuesJson: serializeForJson(old) as Prisma.InputJsonObject } : {}),
    newValuesJson: serializeForJson(sale) as Prisma.InputJsonObject,
  } });
}

export async function auditCashVariance(tx: Prisma.TransactionClient, userId: bigint, sale: SaleRecord, old?: SaleRecord) {
  if (sale.cashVariance === null || sale.actualCashCounted === null) return;
  if (old?.cashVariance && old.actualCashCounted && old.cashVariance.equals(sale.cashVariance) &&
    old.actualCashCounted.equals(sale.actualCashCounted) && old.varianceNote === sale.varianceNote) return;
  await tx.auditLog.create({ data: {
    userId, tableName: "daily_pos_sales", recordId: sale.id, action: "CASH_VARIANCE",
    ...(old?.cashVariance ? { oldValuesJson: { actualCashCounted: old.actualCashCounted?.toFixed(2) ?? null, cashVariance: old.cashVariance.toFixed(2), varianceNote: old.varianceNote } } : {}),
    newValuesJson: { actualCashCounted: sale.actualCashCounted.toFixed(2), cashVariance: sale.cashVariance.toFixed(2),
      varianceNote: sale.varianceNote, status: cashVarianceStatus(sale.cashVariance) },
  } });
}

export function salesError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return Response.json({ error: "DUPLICATE_SALE", message: { en: "A sale already exists for this shop and date.", ar: "طھظˆط¬ط¯ ظ…ط¨ظٹط¹ط§طھ ظ„ظ‡ط°ط§ ط§ظ„ظپط±ط¹ ظپظٹ ظ‡ط°ط§ ط§ظ„طھط§ط±ظٹط®." } }, { status: 409 });
  }
  return apiError(error);
}
