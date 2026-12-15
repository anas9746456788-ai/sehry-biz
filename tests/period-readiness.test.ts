import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { ApiError } from "../lib/api";
import { assertCreditInvoiceVoidable, lockCreditInvoiceForVoid } from "../lib/ap-ar";
import { periodReadiness, periodReadinessFilters } from "../lib/fiscal-period";

const period = { companyId: BigInt(1), startDate: new Date("2026-03-01T00:00:00Z"), endDate: new Date("2026-03-31T00:00:00Z") };
const rejects = (status: number, code: string) => (error: unknown) => error instanceof ApiError && error.status === status && error.code === code;

function readinessDb(counts: Partial<Record<string, number>>) {
  const where: Record<string, unknown> = {};
  const model = (name: string) => ({ count: async (args: { where: unknown }) => { where[name] = args.where; return counts[name] ?? 0; } });
  const db = Object.fromEntries(["dailyPosSale", "cashDeposit", "payrollRun", "bankReconciliation", "purchaseBill", "companyExpense", "partyPayment"]
    .map((name) => [name, model(name)])) as unknown as Parameters<typeof periodReadiness>[0];
  return { db, where };
}

test("period readiness blocks on pending bill, expense and party-payment approvals inside the period", async () => {
  const filters = periodReadinessFilters(period);
  for (const [key, dateField] of [["pendingBills", "billDate"], ["pendingExpenses", "expenseDate"], ["pendingPayments", "paymentDate"]] as const) {
    const where = filters[key] as Record<string, unknown>;
    assert.deepEqual(where.approvalStatus, { in: ["PENDING_ACCOUNTANT", "PENDING_ADMIN"] });
    assert.deepEqual(where[dateField], { gte: period.startDate, lt: new Date("2026-04-01T00:00:00Z") });
    assert.equal(where.companyId, BigInt(1));
  }
  assert.equal((await periodReadiness(readinessDb({}).db, period)).ready, true);
  for (const name of ["purchaseBill", "companyExpense", "partyPayment"]) {
    const result = await periodReadiness(readinessDb({ [name]: 2 }).db, period);
    assert.equal(result.pendingApprovals, 2);
    assert.equal(result.ready, false);
  }
});

test("period readiness counts overlapping draft reconciliations and payroll paying into the period", async () => {
  const { draftRecon, draftPayroll } = periodReadinessFilters(period);
  // Overlap, not containment: a Feb 20 - Mar 10 draft must block March.
  assert.deepEqual(draftRecon, { companyId: BigInt(1), status: "DRAFT", statementFromDate: { lte: period.endDate }, statementToDate: { gte: period.startDate } });
  const inMarch = { gte: period.startDate, lt: new Date("2026-04-01T00:00:00Z") };
  assert.deepEqual(draftPayroll, { companyId: BigInt(1), status: "DRAFT", payDate: inMarch });
  // Mismatched dates follow the posting date (payDate), not payMonth.
  const blocksMarch = (run: { payMonth: Date; payDate: Date }) => run.payDate >= inMarch.gte && run.payDate < inMarch.lt && !("payMonth" in draftPayroll);
  assert.equal(blocksMarch({ payMonth: new Date("2026-03-01T00:00:00Z"), payDate: new Date("2026-04-05T00:00:00Z") }), false);
  assert.equal(blocksMarch({ payMonth: new Date("2026-02-01T00:00:00Z"), payDate: new Date("2026-03-05T00:00:00Z") }), true);
  const { db, where } = readinessDb({ bankReconciliation: 1, payrollRun: 1 });
  const result = await periodReadiness(db, period);
  assert.equal(result.draftRecon + result.draftPayroll, 2);
  assert.equal(result.ready, false);
  assert.deepEqual(where.bankReconciliation, draftRecon);
});

test("credit invoice void locks the row before reading and rejects paid or already-void invoices with 409", async () => {
  const calls: string[] = [];
  const invoice = { id: BigInt(5), status: "POSTED", paidAmount: new Prisma.Decimal(0) };
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => { calls.push(strings.join("?")); return []; },
    creditInvoice: { findUnique: async () => { calls.push("read"); return invoice; } },
  } as unknown as Parameters<typeof lockCreditInvoiceForVoid>[0];
  assert.equal(await lockCreditInvoiceForVoid(tx, BigInt(5)), invoice);
  assert.match(calls[0], /FROM credit_invoices WHERE id = \? FOR UPDATE/);
  assert.equal(calls[1], "read");
  assert.doesNotThrow(() => assertCreditInvoiceVoidable(invoice));
  assert.throws(() => assertCreditInvoiceVoidable({ status: "PARTIAL", paidAmount: new Prisma.Decimal("0.01") }), rejects(409, "INVOICE_HAS_PAYMENTS"));
  assert.throws(() => assertCreditInvoiceVoidable({ status: "PAID", paidAmount: new Prisma.Decimal(100) }), rejects(409, "INVOICE_HAS_PAYMENTS"));
  assert.throws(() => assertCreditInvoiceVoidable({ status: "VOID", paidAmount: new Prisma.Decimal(0) }), rejects(409, "INVOICE_ALREADY_VOID"));
  assert.throws(() => assertCreditInvoiceVoidable({ status: "DRAFT", paidAmount: new Prisma.Decimal(0) }), rejects(409, "INVOICE_NOT_POSTED"));
  const missing = { ...tx, creditInvoice: { findUnique: async () => null } } as unknown as typeof tx;
  await assert.rejects(lockCreditInvoiceForVoid(missing, BigInt(9)), rejects(404, "NOT_FOUND"));
});
