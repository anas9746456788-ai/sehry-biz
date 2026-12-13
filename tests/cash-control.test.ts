import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma } from "@prisma/client";
import sharp from "sharp";
import { branchCashInHand, calculateCashVariance, cashVarianceLabels, cashVarianceStatus, expectedCash, varianceNoteRequired } from "../lib/cash-control-calc";
import { cashControlSummary, parseDeposit, parseReview, reviewDeposit, submitDeposit } from "../lib/cash-control";
import { assertBalancedJournal, depositJournalLines, saleJournalLines } from "../lib/gl-calculation";
import { auditCashVariance, calculateSaleWithRates, cashCountData, parseSale, saleData, salesSelect } from "../lib/sales";
import { postSale } from "../lib/accounting";
import { prisma } from "../lib/prisma";
import { readImage, removeImage, saveImage } from "../lib/storage";

const d = (value: string) => new Prisma.Decimal(value);

test("shortage, overage and matched variance math with word-only labels", () => {
  assert.equal(expectedCash("500", "35.50").toFixed(2), "464.50");
  assert.deepEqual(calculateCashVariance("450", "464.50"), { variance: d("-14.50"), status: "SHORTAGE" });
  assert.deepEqual(calculateCashVariance("470.25", "464.50"), { variance: d("5.75"), status: "OVERAGE" });
  assert.deepEqual(calculateCashVariance("464.50", "464.50"), { variance: d("0"), status: "MATCHED" });
  assert.deepEqual(calculateCashVariance(null, "464.50"), { variance: null, status: null });
  assert.throws(() => calculateCashVariance("-1", "10"), /INVALID_CASH_COUNT/);
  assert.equal(cashVarianceStatus(null), null);
  assert.deepEqual(Object.values(cashVarianceLabels), [["Matched", "مطابق"], ["Shortage", "عجز"], ["Overage", "زيادة"]]);
  for (const [en] of Object.values(cashVarianceLabels)) assert.doesNotMatch(en, /red|orange|yellow|green/i);
});

test("variance note is mandatory only when a counted difference exists", () => {
  assert.equal(varianceNoteRequired(null), false);
  assert.equal(varianceNoteRequired("0"), false);
  assert.equal(varianceNoteRequired("-0.01"), true);
  assert.equal(varianceNoteRequired("3"), true);
  const base = { shopId: "1", saleDate: "2026-12-12", cash: "100", cards: {} };
  assert.equal(parseSale(base).actualCashCounted, undefined);
  assert.equal(parseSale({ ...base, actualCashCounted: null }).actualCashCounted, null);
  assert.equal(parseSale({ ...base, actualCashCounted: "95.5" }).actualCashCounted, "95.5");
  assert.throws(() => parseSale({ ...base, actualCashCounted: "-1" }), /INVALID_CASH_COUNT/);
  assert.throws(() => parseSale({ ...base, actualCashCounted: "1.001" }), /INVALID_CASH_COUNT/);
  assert.throws(() => parseSale({ ...base, varianceNote: "x".repeat(301) }), /INVALID_INPUT/);
});

test("cash-in-hand formula combines counter cash, COD cash, expenses, verified deposits and variance", () => {
  assert.equal(branchCashInHand({ counterCash: "1000", codCashHandover: "200", branchCashExpenses: "150", verifiedDeposits: "800", netVariance: "-12.50" }).toFixed(2), "237.50");
  assert.equal(branchCashInHand({ counterCash: "0", codCashHandover: "0", branchCashExpenses: "0", verifiedDeposits: "0", netVariance: "0" }).toFixed(2), "0.00");
});

test("sale journals with shortage/overage and deposit journals are balanced; legacy sales unchanged", () => {
  const sale = { shopId: BigInt(1), cashAmt: d("500"), totalGross: d("500"), outputVat: d("65.22"), totalMdrFee: d("0"), mdrInputVat: d("0"), netSettlement: d("0") };
  const legacy = saleJournalLines(sale);
  assert.deepEqual(legacy.map((line) => line.accountCode), ["1010", "1020", "5020", "1030", "4010", "2020"]);
  const shortage = saleJournalLines({ ...sale, cashVariance: d("-20") });
  assert.equal(assertBalancedJournal(shortage).debit.toFixed(2), "500.00");
  assert.equal(shortage.find((line) => line.accountCode === "1010")?.debit.toString(), "480");
  assert.equal(shortage.find((line) => line.accountCode === "6070")?.debit.toString(), "20");
  const overage = saleJournalLines({ ...sale, cashVariance: d("7.5") });
  assert.equal(assertBalancedJournal(overage).debit.toFixed(2), "507.50");
  assert.equal(overage.find((line) => line.accountCode === "6070")?.credit.toString(), "7.5");
  assert.equal(saleJournalLines({ ...sale, cashVariance: d("0") }).some((line) => line.accountCode === "6070"), false);
  const deposit = depositJournalLines({ shopId: BigInt(1), amount: d("800") });
  assert.equal(assertBalancedJournal(deposit).debit.toFixed(2), "800.00");
  assert.deepEqual(deposit.map((line) => [line.accountCode, line.debit.toString(), line.credit.toString()]), [["1020", "800", "0"], ["1010", "0", "800"]]);
});

test("deposit and review payloads are validated", () => {
  const input = { shopId: "1", depositDate: "2026-12-12", amount: "800", bankNameOrAccount: "Al Rajhi" };
  assert.equal(parseDeposit(input).amount.toFixed(2), "800.00");
  assert.throws(() => parseDeposit({ ...input, amount: "0" }), /INVALID_DEPOSIT_AMOUNT/);
  assert.throws(() => parseDeposit({ ...input, amount: "1.001" }), /INVALID_DEPOSIT_AMOUNT/);
  assert.throws(() => parseDeposit({ ...input, bankNameOrAccount: " " }), /BANK_REQUIRED/);
  assert.throws(() => parseDeposit({ ...input, coveredFromDate: "2026-12-10", coveredToDate: "2026-12-01" }), /INVALID_DATE/);
  assert.throws(() => parseReview({ action: "REJECT" }), /REJECTION_REASON_REQUIRED/);
  assert.deepEqual(parseReview({ action: "VERIFY" }), { action: "VERIFY" });
});

test("deposit slips are compressed below 250 KB", async () => {
  const input = await sharp(randomBytes(1500 * 1500 * 3), { raw: { width: 1500, height: 1500, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  assert.ok(input.length > 250 * 1024);
  const url = await saveImage(new File([new Uint8Array(input)], "slip.jpg", { type: "image/jpeg" }), "deposits", 250 * 1024);
  try {
    assert.match(url, /^\/api\/uploads\/deposits\/.+\.webp$/);
    const output = await readImage(url.slice("/api/uploads/".length).split("/"));
    assert.ok(output.length <= 250 * 1024);
  } finally { await removeImage(url); }
});

class Rollback extends Error {}
const dbSkip = { skip: !process.env.CASH_CONTROL_DB_TEST };
async function fixture(tx: Prisma.TransactionClient) {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const base = await tx.shop.findFirstOrThrow({ select: { companyId: true } });
  const admin = await tx.user.findFirstOrThrow({ where: { role: { roleCode: "FULL_ACCESS_ADMIN" } }, select: { id: true } });
  const category = await tx.shopCategory.findFirstOrThrow();
  const shop = await tx.shop.create({ data: { companyId: base.companyId, shopCode: `CC-${suffix}`, nameEn: "Cash test", nameAr: "اختبار", categoryId: category.id, settlementType: "OWN_STORE" } });
  const deposit = (amount = "300", extra: Record<string, unknown> = {}) =>
    parseDeposit({ shopId: String(shop.id), depositDate: "2026-12-12", amount, bankNameOrAccount: "Test bank", ...extra });
  return { shop, admin, deposit };
}
const sumLines = (lines: { debit: Prisma.Decimal; credit: Prisma.Decimal }[]) =>
  [lines.reduce((s, l) => s.plus(l.debit), d("0")).toFixed(2), lines.reduce((s, l) => s.plus(l.credit), d("0")).toFixed(2)];

test("database deposit lifecycle: submit, verify with balanced journal, audit and immutability", dbSkip, async () => {
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx);
    const submitted = await submitDeposit(tx, f.deposit("300"), { id: f.admin.id, manager: false }, null);
    assert.equal(submitted.status, "SUBMITTED");
    const verified = await reviewDeposit(tx, submitted.id, { action: "VERIFY" }, f.admin.id);
    assert.equal(verified.status, "VERIFIED"); assert.ok(verified.verifiedAt);
    const journal = await tx.journalEntry.findFirstOrThrow({ where: { refTable: "cash_deposits", refId: submitted.id }, include: { lines: { include: { account: true } } } });
    assert.deepEqual(sumLines(journal.lines), ["300.00", "300.00"]);
    assert.deepEqual(journal.lines.map((l) => l.account.accountCode).sort(), ["1010", "1020"]);
    await assert.rejects(reviewDeposit(tx, submitted.id, { action: "VERIFY" }, f.admin.id), /DEPOSIT_ALREADY_REVIEWED/);
    await assert.rejects(reviewDeposit(tx, submitted.id, { action: "REJECT", rejectionReason: "x" }, f.admin.id), /DEPOSIT_ALREADY_REVIEWED/);
    const actions = (await tx.auditLog.findMany({ where: { tableName: "cash_deposits", recordId: submitted.id }, select: { action: true } })).map((a) => a.action).sort();
    assert.deepEqual(actions, ["DEPOSIT_SUBMITTED", "DEPOSIT_VERIFIED"]);
    const summary = await cashControlSummary(tx, f.shop.companyId);
    assert.equal(summary.shops.find((row) => row.shop.id === f.shop.id)?.verifiedDeposits, "300.00");
    await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    throw new Rollback();
  }, { timeout: 30000 }), Rollback);
});

test("database trigger blocks editing or deleting verified deposits", dbSkip, async () => {
  for (const mutate of [
    (tx: Prisma.TransactionClient, id: bigint) => tx.cashDeposit.update({ where: { id }, data: { amount: "1" } }),
    (tx: Prisma.TransactionClient, id: bigint) => tx.cashDeposit.update({ where: { id }, data: { status: "SUBMITTED", verifiedById: null, verifiedAt: null } }),
    (tx: Prisma.TransactionClient, id: bigint) => tx.cashDeposit.delete({ where: { id } }),
  ]) {
    await assert.rejects(prisma.$transaction(async (tx) => {
      const f = await fixture(tx);
      const created = await submitDeposit(tx, f.deposit("120", { verifyNow: true }), { id: f.admin.id, manager: false }, null);
      assert.equal(created.status, "VERIFIED");
      await mutate(tx, created.id);
    }, { timeout: 30000 }), /reviewed cash deposit cannot be (updated|deleted)/);
  }
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx);
    const shop = await tx.shop.findUniqueOrThrow({ where: { id: f.shop.id } });
    await tx.cashDeposit.create({ data: { companyId: shop.companyId, shopId: shop.id, depositDate: new Date("2026-12-12"), amount: "5", bankNameOrAccount: "x", submittedById: f.admin.id, status: "VERIFIED", verifiedById: f.admin.id, verifiedAt: new Date() } });
  }, { timeout: 30000 }), /cash deposit must be created as submitted|cash_deposit_status_fields/);
});

test("database rejection requires reason, posts nothing and is final", dbSkip, async () => {
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx);
    const submitted = await submitDeposit(tx, f.deposit("75"), { id: f.admin.id, manager: false }, null);
    const rejected = await reviewDeposit(tx, submitted.id, parseReview({ action: "REJECT", rejectionReason: "Slip unreadable" }), f.admin.id);
    assert.equal(rejected.status, "REJECTED"); assert.equal(rejected.rejectionReason, "Slip unreadable");
    assert.equal(await tx.journalEntry.count({ where: { refTable: "cash_deposits", refId: submitted.id } }), 0);
    await assert.rejects(reviewDeposit(tx, submitted.id, { action: "VERIFY" }, f.admin.id), /DEPOSIT_ALREADY_REVIEWED/);
    assert.equal(await tx.auditLog.count({ where: { tableName: "cash_deposits", recordId: submitted.id, action: "DEPOSIT_REJECTED" } }), 1);
    throw new Rollback();
  }, { timeout: 30000 }), Rollback);
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx);
    const submitted = await submitDeposit(tx, f.deposit("75"), { id: f.admin.id, manager: false }, null);
    await tx.cashDeposit.update({ where: { id: submitted.id }, data: { status: "REJECTED", verifiedById: f.admin.id, verifiedAt: new Date() } });
  }, { timeout: 30000 }), /cash_deposit_status_fields/);
});

test("database managers cannot deposit for unassigned shops or verify directly", dbSkip, async () => {
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx);
    await submitDeposit(tx, f.deposit(), { id: f.admin.id, manager: true }, null);
  }, { timeout: 30000 }), /ACCESS_DENIED/);
});

test("database sale variance: shortage posts balanced 6070 journal, CHECKs enforce note, legacy sale posts unchanged", dbSkip, async () => {
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx);
    const make = async (day: string, body: Record<string, unknown>) => {
      const input = parseSale({ shopId: String(f.shop.id), saleDate: day, cash: "500", cards: {}, ...body });
      const calculated = calculateSaleWithRates(input, [], []);
      const sale = await tx.dailyPosSale.create({ data: { ...saleData(calculated), ...(await cashCountData(tx, input)), companyId: f.shop.companyId, postedBy: f.admin.id } });
      await tx.dailyPosSale.update({ where: { id: sale.id }, data: { isLocked: true } });
      await postSale(tx, sale.id, f.admin.id);
      return tx.journalEntry.findFirstOrThrow({ where: { refTable: "daily_pos_sales", refId: sale.id }, include: { lines: { include: { account: true } } } });
    };
    await assert.rejects(cashCountData(tx, parseSale({ shopId: String(f.shop.id), saleDate: "2026-12-01", cash: "500", cards: {}, actualCashCounted: "480" })), /VARIANCE_NOTE_REQUIRED/);
    const short = await make("2026-12-01", { actualCashCounted: "480", varianceNote: "Change given twice" });
    const shortSale = await tx.dailyPosSale.findUniqueOrThrow({ where: { id: short.refId }, select: salesSelect });
    await auditCashVariance(tx, f.admin.id, shortSale);
    const varianceAudit = await tx.auditLog.findFirstOrThrow({ where: { tableName: "daily_pos_sales", recordId: short.refId, action: "CASH_VARIANCE" } });
    assert.equal((varianceAudit.newValuesJson as { status: string }).status, "SHORTAGE");
    assert.deepEqual(sumLines(short.lines), ["500.00", "500.00"]);
    const shortLine = short.lines.find((l) => l.account.accountCode === "6070");
    assert.equal(shortLine?.debit.toFixed(2), "20.00");
    assert.equal(short.lines.find((l) => l.account.accountCode === "1010")?.debit.toFixed(2), "480.00");
    const over = await make("2026-12-02", { actualCashCounted: "505", varianceNote: "Tip left" });
    assert.equal(over.lines.find((l) => l.account.accountCode === "6070")?.credit.toFixed(2), "5.00");
    assert.deepEqual(sumLines(over.lines), ["505.00", "505.00"]);
    const legacy = await make("2026-12-03", {});
    assert.equal(legacy.lines.some((l) => l.account.accountCode === "6070"), false);
    assert.deepEqual(sumLines(legacy.lines), ["500.00", "500.00"]);
    const summary = await cashControlSummary(tx, f.shop.companyId);
    const row = summary.shops.find((item) => item.shop.id === f.shop.id);
    assert.equal(row?.netVariance, "-15.00"); assert.equal(row?.cashAtBranch, "1485.00");
    throw new Rollback();
  }, { timeout: 30000 }), Rollback);
  await assert.rejects(prisma.$transaction(async (tx) => {
    const f = await fixture(tx);
    await tx.dailyPosSale.create({ data: { ...saleData(calculateSaleWithRates(parseSale({ shopId: String(f.shop.id), saleDate: "2026-12-04", cash: "10", cards: {} }), [], [])),
      companyId: f.shop.companyId, postedBy: f.admin.id, actualCashCounted: "8", cashVariance: "-2" } });
  }, { timeout: 30000 }), /daily_sale_variance_note_required/);
});

test("database Cash Short & Over account seed is idempotent", dbSkip, async () => {
  await assert.rejects(prisma.$transaction(async (tx) => {
    const seed = () => tx.chartOfAccount.upsert({ where: { accountCode: "6070" }, update: {},
      create: { accountCode: "6070", nameEn: "Cash Short & Over", nameAr: "عجز وزيادة النقدية", accountType: "EXPENSE", isSystemAccount: true } });
    await seed(); await seed();
    assert.equal(await tx.$executeRaw`INSERT INTO chart_of_accounts (account_code, name_en, name_ar, account_type, is_system_account, is_active)
      VALUES ('6070', 'Cash Short & Over', 'x', 'EXPENSE', true, true) ON CONFLICT (account_code) DO NOTHING`, 0);
    const accounts = await tx.chartOfAccount.findMany({ where: { accountCode: "6070" } });
    assert.equal(accounts.length, 1); assert.equal(accounts[0].accountType, "EXPENSE"); assert.equal(accounts[0].nameEn, "Cash Short & Over");
    throw new Rollback();
  }), Rollback);
});
