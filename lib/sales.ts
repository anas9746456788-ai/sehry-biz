import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";
import { parseId } from "@/lib/auth";
import { calculateSales, salesCardTypes, type SalesAmounts } from "@/lib/sales-calc";
import { serializeForJson } from "@/lib/serialize";

export const salesSelect = {
  id: true, shopId: true, companyId: true, saleDate: true, cashAmt: true,
  madaGross: true, madaRatePct: true, visaGross: true, visaRatePct: true,
  mcGross: true, mcRatePct: true, amexGross: true, amexRatePct: true,
  otherCardGross: true, otherRatePct: true, totalGross: true, outputVat: true,
  totalMdrFee: true, mdrInputVat: true, netSettlement: true, zReportPdfUrl: true,
  isLocked: true, postedBy: true, createdAt: true,
  shop: { select: { shopCode: true, nameEn: true, nameAr: true, settlementType: true } },
  company: { select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } },
} satisfies Prisma.DailyPosSaleSelect;
export type SaleRecord = Prisma.DailyPosSaleGetPayload<{ select: typeof salesSelect }>;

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
  const parsed = {} as SalesAmounts["cards"];
  for (const type of salesCardTypes) {
    const item = cards[type];
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new ApiError(400, "INVALID_INPUT");
    const entry = item as Record<string, unknown>;
    if (typeof entry.amount !== "string" || typeof entry.ratePct !== "string") throw new ApiError(400, "INVALID_INPUT");
    parsed[type] = { amount: entry.amount, ratePct: entry.ratePct, vatPct: "15.00" };
  }
  const input = { cash: value.cash, cards: parsed };
  let calculated;
  try { calculated = calculateSales(input); }
  catch (error) {
    if (error instanceof Error && ["INVALID_SALES_AMOUNT", "INVALID_SALES_RATE"].includes(error.message)) throw new ApiError(400, error.message);
    throw error;
  }
  const limit = new Prisma.Decimal("9999999999999.99");
  if ([calculated.totalGross, calculated.outputVat, calculated.totalMdrFee, calculated.mdrInputVat, calculated.netSettlement]
    .some((number) => new Prisma.Decimal(number).abs().greaterThan(limit))) throw new ApiError(400, "INVALID_SALES_AMOUNT");
  return { shopId: salesId(value.shopId), saleDate: salesDate(value.saleDate), input, calculated };
}

export function saleData(sale: ReturnType<typeof parseSale>) {
  const c = sale.input.cards, totals = sale.calculated;
  return {
    shopId: sale.shopId, saleDate: sale.saleDate, cashAmt: sale.input.cash,
    madaGross: c.MADA.amount, madaRatePct: c.MADA.ratePct, visaGross: c.VISA.amount, visaRatePct: c.VISA.ratePct,
    mcGross: c.MASTERCARD.amount, mcRatePct: c.MASTERCARD.ratePct, amexGross: c.AMEX.amount, amexRatePct: c.AMEX.ratePct,
    otherCardGross: c.OTHER.amount, otherRatePct: c.OTHER.ratePct, totalGross: totals.totalGross,
    outputVat: totals.outputVat, totalMdrFee: totals.totalMdrFee, mdrInputVat: totals.mdrInputVat, netSettlement: totals.netSettlement,
  };
}

export function saleBreakdown(sale: SaleRecord) {
  return calculateSales({ cash: sale.cashAmt.toFixed(2), cards: {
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

export function salesError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return Response.json({ error: "DUPLICATE_SALE", message: { en: "A sale already exists for this shop and date.", ar: "توجد مبيعات لهذا الفرع في هذا التاريخ." } }, { status: 409 });
  }
  return apiError(error);
}
