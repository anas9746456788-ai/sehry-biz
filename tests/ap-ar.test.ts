import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { agingBucket, agingTotals, soaRunningBalance, validateAllocation, validateCreditLimit, billStatus, buildStatement, customerStatementMovements, historicalApItems, historicalArItems, historicalOutstanding, supplierStatementMovements } from "../lib/ap-ar";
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

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
const alloc = (amount: string, paymentDate: string, approvalStatus = "APPROVED") => ({ allocatedAmount: amount, payment: { paymentDate: d(paymentDate), approvalStatus } });

test("Historical A/P & A/R exclude future documents, future payments, and unapproved payments", () => {
  const asOf = d("2026-06-30");
  const ap = historicalApItems([
    { billDate: d("2026-06-01"), dueDate: d("2026-06-15"), totalAmount: "1000", paymentMethod: "CREDIT", approvalStatus: "APPROVED",
      allocations: [alloc("300", "2026-06-20"), alloc("200", "2026-07-05"), alloc("100", "2026-06-10", "PENDING_ADMIN"), alloc("50", "2026-06-10", "REJECTED")] },
    { billDate: d("2026-07-01"), dueDate: null, totalAmount: "500", paymentMethod: "CREDIT", approvalStatus: "APPROVED", allocations: [] },
    { billDate: d("2026-06-01"), dueDate: null, totalAmount: "400", paymentMethod: "CREDIT", approvalStatus: "PENDING_ACCOUNTANT", allocations: [] },
    { billDate: d("2026-06-01"), dueDate: null, totalAmount: "250", paymentMethod: "CASH", approvalStatus: "APPROVED", allocations: [] },
    { billDate: d("2026-05-01"), dueDate: null, totalAmount: "80", paymentMethod: "CREDIT", approvalStatus: "APPROVED", allocations: [alloc("80", "2026-06-01")] },
  ], asOf);
  assert.deepEqual(ap.map((item) => item.outstanding.toFixed(2)), ["700.00"]);
  assert.equal(agingTotals(ap, asOf).days30.toFixed(2), "700.00");

  const ar = historicalArItems([
    { invoiceDate: d("2026-06-01"), dueDate: d("2026-07-01"), totalAmount: "500", status: "PAID", allocations: [alloc("500", "2026-07-02")] },
    { invoiceDate: d("2026-06-01"), dueDate: d("2026-07-01"), totalAmount: "300", status: "PARTIAL", allocations: [alloc("100", "2026-06-30"), alloc("100", "2026-06-15", "REJECTED")] },
    { invoiceDate: d("2026-06-01"), dueDate: d("2026-07-01"), totalAmount: "900", status: "DRAFT", allocations: [] },
    { invoiceDate: d("2026-06-01"), dueDate: d("2026-07-01"), totalAmount: "900", status: "VOID", allocations: [] },
    { invoiceDate: d("2026-07-01"), dueDate: d("2026-07-31"), totalAmount: "900", status: "POSTED", allocations: [] },
  ], asOf);
  assert.deepEqual(ar.map((item) => item.outstanding.toFixed(2)), ["500.00", "200.00"]);
  assert.equal(historicalOutstanding({ date: d("2026-06-01"), totalAmount: "100", allocations: [alloc("100.004", "2026-06-02")] }, asOf).toFixed(2), "0.00");
});

test("Statement of account uses dynamic opening, unified chronological order, and approved movements only", () => {
  const created = d("2026-01-01");
  const pay = (id: number, date: string, amount: string, approvalStatus = "APPROVED") => ({ id: BigInt(id), paymentDate: d(date), createdAt: created, amount, referenceNo: `P${id}`, approvalStatus });
  const movements = customerStatementMovements([
    { id: BigInt(1), invoiceDate: d("2026-02-10"), createdAt: created, invoiceNo: "INV-1", totalAmount: "1000", status: "PARTIAL" },
    { id: BigInt(2), invoiceDate: d("2026-03-05"), createdAt: created, invoiceNo: "INV-2", totalAmount: "400", status: "POSTED" },
    { id: BigInt(3), invoiceDate: d("2026-03-01"), createdAt: created, invoiceNo: "INV-3", totalAmount: "700", status: "DRAFT" },
    { id: BigInt(4), invoiceDate: d("2026-03-02"), createdAt: created, invoiceNo: "INV-4", totalAmount: "700", status: "VOID" },
    { id: BigInt(5), invoiceDate: d("2026-04-01"), createdAt: created, invoiceNo: "INV-5", totalAmount: "999", status: "POSTED" },
  ], [
    pay(10, "2026-02-20", "300"), pay(11, "2026-02-25", "50", "PENDING_ADMIN"),
    pay(12, "2026-03-05", "100"), pay(13, "2026-03-03", "250"), pay(14, "2026-03-04", "75", "REJECTED"),
  ]);
  const statement = buildStatement("100", movements, d("2026-03-01"), d("2026-03-31"));
  assert.equal(statement.openingBalance.toFixed(2), "800.00");
  assert.deepEqual(statement.rows.map((row) => [row.reference, row.runningBalance.toFixed(2)]), [["P13", "550.00"], ["INV-2", "950.00"], ["P12", "850.00"]]);
  assert.equal(statement.closingBalance.toFixed(2), "850.00");

  const supplier = buildStatement("0", supplierStatementMovements([
    { id: BigInt(1), billDate: d("2026-03-02"), createdAt: created, billNumber: "B-1", totalAmount: "500", paymentMethod: "CREDIT", approvalStatus: "APPROVED" },
    { id: BigInt(2), billDate: d("2026-03-01"), createdAt: created, billNumber: "B-2", totalAmount: "200", paymentMethod: "CASH", approvalStatus: "APPROVED" },
    { id: BigInt(3), billDate: d("2026-03-01"), createdAt: created, billNumber: "B-3", totalAmount: "900", paymentMethod: "CREDIT", approvalStatus: "REJECTED" },
  ], [pay(20, "2026-03-02", "120")]), d("2026-03-01"), d("2026-03-31"));
  assert.deepEqual(supplier.rows.map((row) => row.reference), ["B-2", "B-1", "P20"]);
  assert.equal(supplier.closingBalance.toFixed(2), "380.00");
});
