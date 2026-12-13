import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma, type DailySaleChannelBreakdown } from "@prisma/client";
import { calculateChannelLine, calculateSales, salesCardTypes } from "../lib/sales-calc";
import { settlementProgress, settlementTotals } from "../lib/settlement-calc";
import { assertBalancedJournal, saleJournalLines, settlementJournalLines } from "../lib/gl-calculation";
import { parseSale, calculateSaleWithRates, saleData, replaceChannelBreakdowns } from "../lib/sales";
import { parseSettlement, recordSettlement, reversedChannelSaleIds, settlementSummary } from "../lib/settlements";
import { parseSalesChannel } from "../lib/sales-channels";
import { postSale, reverseJournal } from "../lib/accounting";
import { seedDefaultSalesChannels } from "../lib/sales-channel-defaults";
import { prisma } from "../lib/prisma";
import { saudiToday } from "../lib/expiry";
import sharp from "sharp";
import { readImage, removeImage, saveImage } from "../lib/storage";

const d = (value: string) => new Prisma.Decimal(value);
const cards = Object.fromEntries(salesCardTypes.map((type) => [type, { amount: "0", ratePct: "0", vatPct: "15" }])) as Parameters<typeof calculateSales>[0]["cards"];

test("channel math rounds per channel and preserves legacy Cash/Card totals", () => {
  assert.deepEqual(calculateChannelLine("12.35", "22"), { gross: "12.35", commissionPct: "22.00", commission: "2.72", netReceivable: "9.63" });
  assert.equal(calculateChannelLine("0.05", "10").commission, "0.01");
  const legacy = calculateSales({ cash: "115", cards: { ...cards, MADA: { amount: "100", ratePct: "2", vatPct: "15" } } });
  assert.equal(legacy.totalGross, "215.00"); assert.equal(legacy.outputVat, "28.04"); assert.equal(legacy.netSettlement, "97.70");
  const upgraded = calculateSales({ cash: "115", cards: { ...cards, MADA: { amount: "100", ratePct: "2", vatPct: "15" } },
    channels: [{ channelId: "1", amount: "115", commissionPct: "22" }, { channelId: "2", amount: "50", commissionPct: "0" }] });
  assert.equal(upgraded.totalGross, "380.00"); assert.equal(upgraded.outputVat, "49.57");
  assert.equal(upgraded.channelCommission, "25.30"); assert.equal(upgraded.channelNetReceivable, "139.70");
  assert.equal(upgraded.netSettlement, legacy.netSettlement);
  assert.throws(() => calculateChannelLine("1", "100.01"), /INVALID_SALES_RATE/);
  assert.throws(() => calculateChannelLine("-1", "20"), /INVALID_SALES_AMOUNT/);
});

test("server snapshots active rates, rejects foreign/inactive and duplicate channel IDs", () => {
  const input = parseSale({ shopId: "1", saleDate: "2026-12-12", cash: "0", cards: {}, channels: [
    { channelId: "4", amount: "115", commissionPct: "0" },
  ] });
  const calculated = calculateSaleWithRates(input, [], [{ id: BigInt(4), commissionPercent: d("22") }]);
  assert.equal(calculated.breakdowns[0].commissionAmount, "25.30");
  assert.equal(calculated.breakdowns[0].commissionRateSnapshot, "22.00");
  assert.throws(() => calculateSaleWithRates(input, [], []), /CHANNEL_NOT_AVAILABLE/);
  assert.throws(() => parseSale({ shopId: "1", saleDate: "2026-12-12", cash: "0", cards: {},
    channels: [{ channelId: "4", amount: "1" }, { channelId: "4", amount: "2" }] }), /INVALID_INPUT/);
  assert.deepEqual(parseSale({ shopId: "1", saleDate: "2026-12-12", cash: "115", cards: {} }).channels, []);
});

test("partial/full collections and fee adjustments are exact and over-settlement is rejected", () => {
  assert.deepEqual(settlementProgress("78", "0", "30"), { settledAmount: d("30"), settlementStatus: "PARTIAL" });
  assert.equal(settlementProgress("78", "30", "48").settlementStatus, "SETTLED");
  assert.throws(() => settlementProgress("78", "30", "48.01"), /OVER_SETTLEMENT/);
  assert.throws(() => settlementProgress("78", "0", "0"), /INVALID_SETTLEMENT_AMOUNT/);
  assert.throws(() => settlementProgress("78", "0", "1.001"), /INVALID_SETTLEMENT_AMOUNT/);
  const totals = settlementTotals(["30", "48"], "3");
  assert.equal(totals.grossSettledAmount.toFixed(2), "78.00"); assert.equal(totals.netReceivedAmount.toFixed(2), "75.00");
  assert.throws(() => settlementTotals(["10"], "10.01"), /INVALID_SETTLEMENT_AMOUNT/);
  assert.throws(() => settlementTotals(["10"], "-1"), /INVALID_SETTLEMENT_AMOUNT/);
});

test("channel sales and cash/bank collections balance with all receivable types", () => {
  const lines = saleJournalLines({ shopId: BigInt(1), cashAmt: d("115"), totalGross: d("495"), outputVat: d("64.57"),
    totalMdrFee: d("2"), mdrInputVat: d("0.30"), netSettlement: d("97.70"),
    channelBreakdowns: [
      { netReceivable: d("100"), commissionAmount: d("0"), salesChannel: { channelType: "OWN_COD" } },
      { netReceivable: d("78"), commissionAmount: d("22"), salesChannel: { channelType: "DELIVERY_APP" } },
      { netReceivable: d("80"), commissionAmount: d("0"), salesChannel: { channelType: "CORPORATE_CREDIT" } },
    ] });
  assert.equal(assertBalancedJournal(lines).debit.toFixed(2), "495.00");
  for (const [channelType, accountCode] of [["OWN_COD", "1050"], ["DELIVERY_APP", "1060"], ["CORPORATE_CREDIT", "1070"]] as const) {
    for (const paymentDestination of ["CASH_HAND", "BANK"] as const) {
      const payout = settlementJournalLines({ shopId: BigInt(1), channelType, paymentDestination, ...settlementTotals(["78"], "3") });
      assert.equal(assertBalancedJournal(payout).credit.toFixed(2), "78.00");
      assert.equal(payout[0].accountCode, paymentDestination === "BANK" ? "1020" : "1010");
      assert.equal(payout[2].accountCode, accountCode);
    }
  }
});

test("channel and settlement input validation rejects malformed financial payloads", () => {
  const channel = { companyId: "1", nameEn: "App", nameAr: "تطبيق", channelType: "DELIVERY_APP", commissionPercent: "22", settlementDays: 7, isActive: true };
  assert.equal(parseSalesChannel(channel).commissionPercent.toFixed(2), "22.00");
  assert.throws(() => parseSalesChannel({ ...channel, commissionPercent: "100.01" }), /INVALID_INPUT/);
  assert.throws(() => parseSalesChannel({ ...channel, settlementDays: 1.5 }), /INVALID_INPUT/);
  const input = { companyId: "1", shopId: "1", channelId: "1", settlementDate: "2026-12-12", settlementType: "DELIVERY_APP_PAYOUT",
    paymentDestination: "BANK", allocations: [{ breakdownId: "1", amount: "1" }], feeAdjustment: "0" };
  assert.equal(parseSettlement(input).allocations.length, 1);
  assert.throws(() => parseSettlement({ ...input, allocations: [] }), /INVALID_INPUT/);
  assert.throws(() => parseSettlement({ ...input, allocations: [...input.allocations, ...input.allocations] }), /INVALID_INPUT/);
  assert.throws(() => parseSettlement({ ...input, feeAdjustment: "-1" }), /INVALID_SETTLEMENT_AMOUNT/);
});

test("settlement slips are compressed below 250 KB without creating public files", async () => {
  const input = await sharp(randomBytes(1500 * 1500 * 3), { raw: { width: 1500, height: 1500, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  assert.ok(input.length > 250 * 1024);
  const file = new File([new Uint8Array(input)], "slip.jpg", { type: "image/jpeg" });
  const url = await saveImage(file, "settlements", 250 * 1024);
  try {
    assert.match(url, /^\/api\/uploads\/settlements\/.+\.webp$/);
    const output = await readImage(url.slice("/api/uploads/".length).split("/"));
    assert.ok(output.length <= 250 * 1024);
    assert.equal((await sharp(output).metadata()).format, "webp");
  } finally { await removeImage(url); }
});
class Rollback extends Error {}
async function fixture(tx: Prisma.TransactionClient, type: "OWN_COD" | "DELIVERY_APP" = "DELIVERY_APP") {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const shop = await tx.shop.findFirstOrThrow({ select: { id: true, companyId: true } });
  const user = await tx.user.findFirstOrThrow({ where: { role: { roleCode: "FULL_ACCESS_ADMIN" } }, select: { id: true } });
  const channel = await tx.salesChannel.create({ data: { companyId: shop.companyId, nameEn: `Settlement test ${suffix}`, nameAr: "اختبار", channelType: type, commissionPercent: type === "OWN_COD" ? "0" : "22" } });
  const category = await tx.shopCategory.findFirstOrThrow();
  const testShop = await tx.shop.create({ data: { companyId: shop.companyId, shopCode: `CT-${suffix}`, nameEn: "Test", nameAr: "اختبار", categoryId: category.id, settlementType: "OWN_STORE" } });
  const rows: DailySaleChannelBreakdown[] = [];
  for (const day of ["2026-12-01", "2026-12-02"]) {
    const calculated = calculateSaleWithRates(parseSale({ shopId: String(testShop.id), saleDate: day, cash: "115", cards: {},
      channels: [{ channelId: String(channel.id), amount: "100" }] }), [], [channel]);
    const sale = await tx.dailyPosSale.create({ data: { ...saleData(calculated), companyId: shop.companyId, postedBy: user.id } });
    await replaceChannelBreakdowns(tx, sale.id, calculated);
    await tx.dailyPosSale.update({ where: { id: sale.id }, data: { isLocked: true } });
    await postSale(tx, sale.id, user.id);
    rows.push(await tx.dailySaleChannelBreakdown.findFirstOrThrow({ where: { dailySaleId: sale.id } }));
  }
  const input = (amounts: string[]) => parseSettlement({ companyId: String(shop.companyId), shopId: String(testShop.id), channelId: String(channel.id),
    settlementDate: "2026-12-12", settlementType: type === "OWN_COD" ? "COD_DRIVER_HANDOVER" : "DELIVERY_APP_PAYOUT", paymentDestination: "BANK",
    allocations: amounts.map((amount, index) => ({ breakdownId: String(rows[index].id), amount })), feeAdjustment: "0" });
  return { channel, shop: testShop, user, rows, input };
}

test("database posts multi-day partial/full collections, audits and preserves seeds", { skip: !process.env.CHANNEL_SETTLEMENT_DB_TEST }, async () => {
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx);
    const partial = await recordSettlement(tx, f.input(["30", "40"]), f.user.id, null);
    assert.equal(partial.grossSettledAmount.toFixed(2), "70.00");
    const first = await tx.dailySaleChannelBreakdown.findUniqueOrThrow({ where: { id: f.rows[0].id } });
    assert.equal(first.settlementStatus, "PARTIAL"); assert.equal(first.settledAmount.toFixed(2), "30.00");
    const full = await recordSettlement(tx, f.input(["48", "38"]), f.user.id, null);
    assert.equal(full.netReceivedAmount.toFixed(2), "86.00");
    assert.equal(await tx.dailySaleChannelBreakdown.count({ where: { id: { in: f.rows.map((r) => r.id) }, settlementStatus: "SETTLED" } }), 2);
    const journal = await tx.journalEntry.findFirstOrThrow({ where: { refTable: "channel_settlements", refId: full.id }, include: { lines: true } });
    assert.equal(journal.isLocked, true);
    assert.equal(journal.lines.reduce((sum, l) => sum.plus(l.debit), d("0")).toFixed(2), "86.00");
    assert.equal(journal.lines.reduce((sum, l) => sum.plus(l.credit), d("0")).toFixed(2), "86.00");
    assert.equal(await tx.auditLog.count({ where: { tableName: "channel_settlements", recordId: { in: [partial.id, full.id] } } }), 2);
    await assert.rejects(reverseJournal(tx, journal.id, f.user.id, saudiToday(), "Blocked"), /SETTLED_SOURCE_IMMUTABLE/);
    await seedDefaultSalesChannels(tx, f.shop.companyId);
    const count = await tx.salesChannel.count({ where: { companyId: f.shop.companyId } });
    await seedDefaultSalesChannels(tx, f.shop.companyId);
    assert.equal(await tx.salesChannel.count({ where: { companyId: f.shop.companyId } }), count);
    await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    throw new Rollback();
  }, { timeout: 30000 }), Rollback);
});

test("database rejects over-collection and multi-day COD handovers", { skip: !process.env.CHANNEL_SETTLEMENT_DB_TEST }, async () => {
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx);
    await recordSettlement(tx, f.input(["78.01"]), f.user.id, null);
  }, { timeout: 30000 }), /OVER_SETTLEMENT/);
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx, "OWN_COD");
    await recordSettlement(tx, f.input(["10", "10"]), f.user.id, null);
  }, { timeout: 30000 }), /COD_SINGLE_DAY_REQUIRED/);
});

test("locked channel snapshots and permanent settlements are protected by database triggers", { skip: !process.env.CHANNEL_SETTLEMENT_DB_TEST }, async () => {
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx);
    await tx.dailySaleChannelBreakdown.update({ where: { id: f.rows[0].id }, data: { referenceNote: "Forbidden" } });
  }, { timeout: 30000 }), /channel breakdown of a locked sale cannot be changed/);
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx);
    const settlement = await recordSettlement(tx, f.input(["10"]), f.user.id, null);
    await tx.channelSettlement.delete({ where: { id: settlement.id } });
  }, { timeout: 30000 }), /recorded settlements cannot be changed or deleted/);
});

test("credit notes remove uncollected channel sales from the settlement scope", { skip: !process.env.CHANNEL_SETTLEMENT_DB_TEST }, async () => {
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx);
    const original = await tx.journalEntry.findFirstOrThrow({ where: { refTable: "daily_pos_sales", refId: f.rows[0].dailySaleId } });
    const before = await settlementSummary(tx, f.shop.companyId);
    await reverseJournal(tx, original.id, f.user.id, saudiToday(), "Test credit note");
    assert.ok((await reversedChannelSaleIds(tx, f.shop.companyId)).includes(f.rows[0].dailySaleId));
    const after = await settlementSummary(tx, f.shop.companyId);
    assert.equal(d(before.pendingApps).minus(after.pendingApps).toFixed(2), "78.00");
    await assert.rejects(recordSettlement(tx, f.input(["1"]), f.user.id, null), /SALE_NOT_VERIFIED/);
    throw new Rollback();
  }, { timeout: 30000 }), Rollback);
});
