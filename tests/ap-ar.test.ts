import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { agingBucket, agingTotals, soaRunningBalance, validateAllocation, validateCreditLimit, billStatus } from "../lib/ap-ar";
import { assertBalancedJournal, creditInvoiceJournalLines, incomingArPaymentJournalLines, outgoingApPaymentJournalLines } from "../lib/gl-calculation";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

test("Aging buckets cover exact 30/60/90 and 90+ boundaries", () => {
  const asOf = new Date("2026-12-13T00:00:00.000Z");
  assert.equal(agingBucket(new Date("2026-12-13T00:00:00.000Z"), asOf), "current");
  assert.equal(agingBucket(new Date("2026-12-12T00:00:00.000Z"), asOf), "days30");
  assert.equal(agingBucket(new Date("2026-11-13T00:00:00.000Z"), asOf), "days30");
  assert.equal(agingBucket(new Date("2026-11-12T00:00:00.000Z"), asOf), "days60");
  assert.equal(agingBucket(new Date("2026-10-14T00:00:00.000Z"), asOf), "days60");
  assert.equal(agingBucket(new Date("2026-10-13T00:00:00.000Z"), asOf), "days90");
  assert.equal(agingBucket(new Date("2026-09-13T00:00:00.000Z"), asOf), "days90Plus");
  const totals = agingTotals([
    { dueDate: new Date("2026-12-13T00:00:00.000Z"), outstanding: "100" },
    { dueDate: new Date("2026-12-01T00:00:00.000Z"), outstanding: "50" },
  ], asOf);
  assert.equal(totals.current.plus(totals.days30).plus(totals.days60).plus(totals.days90).plus(totals.days90Plus).toFixed(2), "150.00");
});

test("SOA running balance and bill status calculations", () => {
  const rows = soaRunningBalance("100", [
    { date: new Date("2026-01-01T00:00:00Z"), debit: "200", credit: "0" },
    { date: new Date("2026-01-02T00:00:00Z"), debit: "0", credit: "50" },
  ]);
  assert.equal(rows[0].runningBalance.toFixed(2), "300.00");
  assert.equal(rows[1].runningBalance.toFixed(2), "250.00");
  assert.equal(billStatus(new Prisma.Decimal(0), new Prisma.Decimal(100)), "UNPAID");
  assert.equal(billStatus(new Prisma.Decimal(40), new Prisma.Decimal(100)), "PARTIAL");
  assert.equal(billStatus(new Prisma.Decimal(100), new Prisma.Decimal(100)), "PAID");
});

test("Partial and multi-bill allocations, credit limit, and balanced A/R A/P journals", () => {
  assert.doesNotThrow(() => validateAllocation(new Prisma.Decimal(100), new Prisma.Decimal(40), new Prisma.Decimal(30)));
  assert.throws(() => validateAllocation(new Prisma.Decimal(100), new Prisma.Decimal(90), new Prisma.Decimal(20)), /OVERPAYMENT/);
  assert.equal(validateCreditLimit(new Prisma.Decimal(800), new Prisma.Decimal(300), new Prisma.Decimal(1000)), false);
  assert.equal(validateCreditLimit(new Prisma.Decimal(700), new Prisma.Decimal(300), new Prisma.Decimal(1000)), true);

  const invoice = creditInvoiceJournalLines({ shopId: BigInt(1), subtotal: new Prisma.Decimal(100), vatAmount: new Prisma.Decimal(15), totalAmount: new Prisma.Decimal(115) });
  const arPayment = incomingArPaymentJournalLines({ shopId: BigInt(1), amount: new Prisma.Decimal(115), paymentMethod: "CASH" });
  const apPayment = outgoingApPaymentJournalLines({ shopId: BigInt(1), amount: new Prisma.Decimal(115), paymentMethod: "BANK_TRANSFER" });
  assert.doesNotThrow(() => assertBalancedJournal(invoice));
  assert.doesNotThrow(() => assertBalancedJournal(arPayment));
  assert.doesNotThrow(() => assertBalancedJournal(apPayment));
});

test("Every Upgrade 4 audit action literal fits 20 characters", () => {
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!/\.tsx?$/.test(path)) continue;
      for (const match of readFileSync(path, "utf8").matchAll(/\baction:\s*"([A-Z_]+)"/g)) {
        if (match[1].length > 20) offenders.push(`${path}: ${match[1]}`);
      }
    }
  };
  for (const dir of ["app","lib","prisma"]) walk(join(process.cwd(), dir));
  assert.deepEqual(offenders, []);
});
