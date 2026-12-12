import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { pendingAccountingCounts, postJournal, postSale, reverseJournal, syncPendingPostings } from "../lib/accounting";
import { saudiToday } from "../lib/expiry";
import { prisma } from "../lib/prisma";

class Rollback extends Error {}

async function freeSaleDate(tx: Prisma.TransactionClient, shopId: bigint, start: Date) {
  for (let offset = 0; offset < 366; offset += 1) {
    const date = new Date(start.getTime() + offset * 86400000);
    const existing = await tx.dailyPosSale.findUnique({
      where: { shopId_saleDate: { shopId, saleDate: date } }, select: { id: true },
    });
    if (!existing) return date;
  }
  throw new Error("No available sale date for accounting test.");
}

test("journal engine posts and reverses balanced locked vouchers atomically", { skip: !process.env.ACCOUNTING_ENGINE_TEST }, async () => {
  const company = await prisma.company.findFirstOrThrow({ select: { id: true } });
  const suffix = BigInt(`1${Date.now()}${randomUUID().replaceAll("-", "").slice(0, 5).replace(/[^0-9]/g, "") || "0"}`);
  await assert.rejects(prisma.$transaction(async (tx) => {
    const original = await postJournal(tx, {
      companyId: company.id, entryDate: saudiToday(), refTable: "accounting_test",
      refId: suffix, description: "Focused accounting test", postedBy: BigInt(1),
      lines: [
        { accountCode: "1010", debit: new Prisma.Decimal("115"), credit: new Prisma.Decimal(0), narration: "Cash", shopId: null },
        { accountCode: "4010", debit: new Prisma.Decimal(0), credit: new Prisma.Decimal("100"), narration: "Revenue", shopId: null },
        { accountCode: "2020", debit: new Prisma.Decimal(0), credit: new Prisma.Decimal("15"), narration: "VAT", shopId: null },
      ],
    });
    assert.equal(original.isLocked, true);
    assert.equal(original.lines.reduce((sum, line) => sum.plus(line.debit), new Prisma.Decimal(0)).toFixed(2), "115.00");
    const reversed = await reverseJournal(tx, original.id, BigInt(1), saudiToday(), "Focused reversal test");
    assert.equal(reversed.isReversal, true);
    assert.equal(reversed.reversedEntryId, original.id);
    assert.equal(reversed.lines.find((line) => line.account.accountCode === "1010")?.credit.toFixed(2), "115.00");
    await assert.rejects(postJournal(tx, {
      companyId: company.id, entryDate: saudiToday(), refTable: "accounting_test",
      refId: suffix, description: "Duplicate", postedBy: BigInt(1), lines: [
        { accountCode: "1010", debit: new Prisma.Decimal("1"), credit: new Prisma.Decimal(0), narration: "Duplicate", shopId: null },
        { accountCode: "4010", debit: new Prisma.Decimal(0), credit: new Prisma.Decimal("1"), narration: "Duplicate", shopId: null },
      ],
    }), /JOURNAL_ALREADY_POSTED/);
    throw new Rollback();
  }, { timeout: 30000 }), Rollback);
});

test("database trigger rejects direct changes and deletion of locked journal vouchers", {
  skip: !process.env.ACCOUNTING_ENGINE_TEST,
}, async () => {
  const [company, account] = await Promise.all([
    prisma.company.findFirstOrThrow({ select: { id: true } }),
    prisma.chartOfAccount.findUniqueOrThrow({ where: { accountCode: "1010" }, select: { id: true } }),
  ]);
  const voucher = `TEST-${randomUUID().replaceAll("-", "").slice(0, 25)}`;
  await assert.rejects(prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.create({ data: {
      voucherNo: voucher, companyId: company.id, entryDate: saudiToday(), refTable: "accounting_trigger_test",
      refId: BigInt(`2${Date.now()}`), description: "Trigger test", isLocked: false, postedBy: BigInt(1),
      lines: { create: { accountId: account.id, debit: "1", credit: "0", narration: "Trigger test" } },
    } });
    await tx.journalEntry.update({ where: { id: entry.id }, data: { isLocked: true } });
    await tx.journalEntry.update({ where: { id: entry.id }, data: { description: "Forbidden change" } });
  }, { timeout: 30000 }), /locked journal entry cannot be updated/);
});

test("financial records cannot be edited in the same update that locks them", {
  skip: !process.env.ACCOUNTING_ENGINE_TEST,
}, async () => {
  const shop = await prisma.shop.findFirstOrThrow({ select: { id: true, companyId: true } });
  await assert.rejects(prisma.$transaction(async (tx) => {
    const saleDate = await freeSaleDate(tx, shop.id, new Date(Date.UTC(2100, 0, 1)));
    const sale = await tx.dailyPosSale.create({ data: {
      companyId: shop.companyId, shopId: shop.id, saleDate, totalGross: "1",
      outputVat: "0", netSettlement: "0", postedBy: BigInt(1),
    } });
    await tx.dailyPosSale.update({ where: { id: sale.id }, data: { isLocked: true, cashAmt: "1" } });
  }, { timeout: 30000 }), /financial record must be locked separately from updates/);
});

test("locked journal lines cannot be moved to an unlocked voucher", {
  skip: !process.env.ACCOUNTING_ENGINE_TEST,
}, async () => {
  const company = await prisma.company.findFirstOrThrow({ select: { id: true } });
  const suffix = randomUUID().replaceAll("-", "");
  await assert.rejects(prisma.$transaction(async (tx) => {
    const original = await postJournal(tx, {
      companyId: company.id, entryDate: saudiToday(), refTable: "accounting_line_test",
      refId: BigInt(`3${Date.now()}`), description: "Locked line test", postedBy: BigInt(1),
      lines: [
        { accountCode: "1010", debit: new Prisma.Decimal("1"), credit: new Prisma.Decimal(0), narration: "Cash" },
        { accountCode: "4010", debit: new Prisma.Decimal(0), credit: new Prisma.Decimal("1"), narration: "Revenue" },
      ],
    });
    const destination = await tx.journalEntry.create({ data: {
      voucherNo: `OPEN-${suffix.slice(0, 24)}`, companyId: company.id, entryDate: saudiToday(),
      refTable: "accounting_line_test", refId: BigInt(`4${Date.now()}`),
      description: "Unlocked destination", postedBy: BigInt(1), isLocked: false,
    } });
    await tx.journalEntryLine.update({
      where: { id: original.lines[0].id }, data: { journalEntryId: destination.id },
    });
  }, { timeout: 30000 }), /lines of a locked journal entry cannot be changed/);
});

test("approved payroll must retain its reviewed data and salary slips", {
  skip: !process.env.ACCOUNTING_ENGINE_TEST,
}, async () => {
  const company = await prisma.company.findFirstOrThrow({ select: { id: true } });
  const freePayrollMonth = async (tx: Prisma.TransactionClient) => {
    for (let offset = 0; offset < 1200; offset += 1) {
      const date = new Date(Date.UTC(2100, offset, 1));
      const existing = await tx.payrollRun.findUnique({
        where: { companyId_payMonth: { companyId: company.id, payMonth: date } }, select: { id: true },
      });
      if (!existing) return date;
    }
    throw new Error("No available payroll month for accounting test.");
  };
  await assert.rejects(prisma.$transaction(async (tx) => {
    const payMonth = await freePayrollMonth(tx);
    const run = await tx.payrollRun.create({ data: {
      companyId: company.id, payMonth, payDate: payMonth, preparedBy: BigInt(1),
    } });
    await tx.payrollRun.update({ where: { id: run.id }, data: { status: "APPROVED", payDate: saudiToday() } });
  }, { timeout: 30000 }), /payroll must be approved without changing its reviewed data/);

  const slipNo = `TEST-${randomUUID().replaceAll("-", "").slice(0, 24)}`;
  await assert.rejects(prisma.$transaction(async (tx) => {
    const payMonth = await freePayrollMonth(tx);
    const run = await tx.payrollRun.create({ data: {
      companyId: company.id, payMonth, payDate: payMonth, preparedBy: BigInt(1),
    } });
    await tx.payrollRun.update({ where: { id: run.id }, data: {
      status: "APPROVED", approvedBy: BigInt(1), approvedAt: new Date(),
    } });
    await tx.salarySlip.create({ data: {
      slipNo, payrollRunId: run.id, companyId: company.id, empId: BigInt(0),
      shopId: BigInt(0), paymentMethod: "CASH",
    } });
  }, { timeout: 30000 }), /salary slips of approved payroll cannot be changed/);
});

test("pending sync applies its batch limit after excluding already-posted sources", {
  skip: !process.env.ACCOUNTING_ENGINE_TEST,
}, async (context) => {
  const companies = await prisma.company.findMany({ select: { id: true } });
  let shop: { id: bigint; companyId: bigint } | null = null;
  for (const company of companies) {
    const pending = await pendingAccountingCounts(prisma, [company.id]);
    if (!pending.sales && !pending.bills && !pending.payroll) {
      shop = await prisma.shop.findFirst({ where: { companyId: company.id }, select: { id: true, companyId: true } });
      if (shop) break;
    }
  }
  if (!shop) {
    context.skip("The test database needs a company without pending sales, bills or payroll.");
    return;
  }
  const companyIds = [shop.companyId];
  await assert.rejects(prisma.$transaction(async (tx) => {
    const firstDate = await freeSaleDate(tx, shop.id, new Date(Date.UTC(2100, 0, 1)));
    const secondDate = await freeSaleDate(tx, shop.id, new Date(firstDate.getTime() + 86400000));
    const createSale = (saleDate: Date) => tx.dailyPosSale.create({ data: {
      companyId: shop.companyId, shopId: shop.id, saleDate, cashAmt: "1", totalGross: "1",
      outputVat: "0", netSettlement: "0", postedBy: BigInt(1), isLocked: true,
    } });
    const first = await createSale(firstDate);
    await createSale(secondDate);
    await postSale(tx, first.id, BigInt(1));
    const pending = await pendingAccountingCounts(tx, companyIds);
    assert.equal(pending.sales, 1);
    const result = await syncPendingPostings(tx, BigInt(1), companyIds, 1);
    assert.deepEqual(result, { posted: 1, sources: { sales: 1, bills: 0, expenses: 0, payroll: 0 } });
    throw new Rollback();
  }, { timeout: 30000 }), Rollback);
});
