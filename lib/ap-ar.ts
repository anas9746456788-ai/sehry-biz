import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";

/**
 * Row lock shared by credit-invoice void and every payment allocation, so a void and an allocation on the same
 * invoice serialise and the loser re-reads committed status/paidAmount (instead of overwriting VOID or voiding a paid invoice).
 */
export async function lockCreditInvoiceRow(tx: Pick<Prisma.TransactionClient, "$queryRaw">, id: bigint) {
  await tx.$queryRaw`SELECT id FROM credit_invoices WHERE id = ${id} FOR UPDATE`;
}

export async function lockCreditInvoiceForVoid(tx: Pick<Prisma.TransactionClient, "$queryRaw" | "creditInvoice">, id: bigint) {
  await lockCreditInvoiceRow(tx, id);
  const invoice = await tx.creditInvoice.findUnique({ where: { id } });
  if (!invoice) throw new ApiError(404, "NOT_FOUND");
  return invoice;
}

export function assertCreditInvoiceVoidable(invoice: { status: string; paidAmount: Prisma.Decimal }) {
  if (invoice.status === "VOID") throw new ApiError(409, "INVOICE_ALREADY_VOID");
  if (invoice.status !== "POSTED" && invoice.status !== "PARTIAL" && invoice.status !== "PAID") throw new ApiError(409, "INVOICE_NOT_POSTED");
  if (!invoice.paidAmount.isZero()) throw new ApiError(409, "INVOICE_HAS_PAYMENTS");
}

export type AgingBucket = "current" | "days30" | "days60" | "days90" | "days90Plus";

export function agingBucket(dueDate: Date, asOfDate: Date): AgingBucket {
  if (dueDate >= asOfDate) return "current";
  const days = Math.floor((asOfDate.getTime() - dueDate.getTime()) / 86400000);
  if (days <= 30) return "days30";
  if (days <= 60) return "days60";
  if (days <= 90) return "days90";
  return "days90Plus";
}

export function agingTotals(items: { dueDate: Date; outstanding: Prisma.Decimal | string }[], asOfDate: Date) {
  const totals: Record<AgingBucket, Prisma.Decimal> = {
    current: new Prisma.Decimal(0), days30: new Prisma.Decimal(0), days60: new Prisma.Decimal(0),
    days90: new Prisma.Decimal(0), days90Plus: new Prisma.Decimal(0),
  };
  for (const item of items) {
    totals[agingBucket(item.dueDate, asOfDate)] = totals[agingBucket(item.dueDate, asOfDate)].plus(item.outstanding);
  }
  return totals;
}

export function soaRunningBalance<T extends { date: Date; debit: Prisma.Decimal | string; credit: Prisma.Decimal | string }>(opening: Prisma.Decimal | string, entries: T[]) {
  let running = new Prisma.Decimal(opening);
  return entries.map((entry) => {
    running = running.plus(entry.debit).minus(entry.credit);
    return { ...entry, runningBalance: running };
  });
}

type Money = Prisma.Decimal | string | number;
const ZERO = new Prisma.Decimal(0);
const POSTED_INVOICE_STATUSES = new Set(["POSTED", "PARTIAL", "PAID"]);

const onOrBefore = (date: Date, asOf: Date) => date.getTime() <= asOf.getTime();
export const isApprovedPayment = (payment: { approvalStatus: string }) => payment.approvalStatus === "APPROVED";
export const isPostedBill = (bill: { approvalStatus: string }) => bill.approvalStatus === "APPROVED";
export const isPostedInvoice = (invoice: { status: string }) => POSTED_INVOICE_STATUSES.has(invoice.status);
// Non-credit bills are created fully paid (lib/bills.ts billData) without allocation rows, so they settle on their bill date.
export const billSettledOnPurchase = (bill: { paymentMethod: string }) => bill.paymentMethod !== "CREDIT";

export type HistoricalAllocation = { allocatedAmount: Money; payment: { paymentDate: Date; approvalStatus: string } };

export function historicalOutstanding(
  document: { date: Date; totalAmount: Money; settledOnDocumentDate?: boolean; allocations: HistoricalAllocation[] },
  asOf: Date,
): Prisma.Decimal {
  if (!onOrBefore(document.date, asOf)) return ZERO;
  const total = new Prisma.Decimal(document.totalAmount);
  if (document.settledOnDocumentDate) return ZERO;
  const paid = document.allocations
    .filter((allocation) => isApprovedPayment(allocation.payment) && onOrBefore(allocation.payment.paymentDate, asOf))
    .reduce((sum, allocation) => sum.plus(allocation.allocatedAmount), ZERO);
  const outstanding = total.minus(paid).toDecimalPlaces(2);
  return outstanding.gt(0) ? outstanding : ZERO;
}

export function historicalApItems(
  bills: { billDate: Date; dueDate: Date | null; totalAmount: Money; paymentMethod: string; approvalStatus: string; allocations: HistoricalAllocation[] }[],
  asOf: Date,
) {
  return bills.filter(isPostedBill).map((bill) => ({
    dueDate: bill.dueDate ?? bill.billDate,
    outstanding: historicalOutstanding({ date: bill.billDate, totalAmount: bill.totalAmount, settledOnDocumentDate: billSettledOnPurchase(bill), allocations: bill.allocations }, asOf),
  })).filter((item) => item.outstanding.gt(0));
}

export function historicalArItems(
  invoices: { invoiceDate: Date; dueDate: Date; totalAmount: Money; status: string; allocations: HistoricalAllocation[] }[],
  asOf: Date,
) {
  return invoices.filter(isPostedInvoice).map((invoice) => ({
    dueDate: invoice.dueDate,
    outstanding: historicalOutstanding({ date: invoice.invoiceDate, totalAmount: invoice.totalAmount, allocations: invoice.allocations }, asOf),
  })).filter((item) => item.outstanding.gt(0));
}

export type StatementMovement = { kind: "DOCUMENT" | "PAYMENT"; id: bigint; date: Date; createdAt: Date; reference: string; description: string; debit: Prisma.Decimal; credit: Prisma.Decimal };
type StatementPayment = { id: bigint; paymentDate: Date; createdAt: Date; amount: Money; referenceNo: string | null; approvalStatus: string };

const paymentMovements = (payments: StatementPayment[]): StatementMovement[] => payments.filter(isApprovedPayment).map((payment) => ({
  kind: "PAYMENT", id: payment.id, date: payment.paymentDate, createdAt: payment.createdAt,
  reference: payment.referenceNo ?? payment.id.toString(), description: "Payment", debit: ZERO, credit: new Prisma.Decimal(payment.amount),
}));

export function supplierStatementMovements(
  bills: { id: bigint; billDate: Date; createdAt: Date; billNumber: string; totalAmount: Money; paymentMethod: string; approvalStatus: string }[],
  payments: StatementPayment[],
): StatementMovement[] {
  return [
    ...bills.filter(isPostedBill).map((bill): StatementMovement => {
      const total = new Prisma.Decimal(bill.totalAmount);
      const settled = billSettledOnPurchase(bill);
      return { kind: "DOCUMENT", id: bill.id, date: bill.billDate, createdAt: bill.createdAt, reference: bill.billNumber,
        description: settled ? "Purchase bill (paid on purchase)" : "Purchase bill", debit: total, credit: settled ? total : ZERO };
    }),
    ...paymentMovements(payments),
  ];
}

export function customerStatementMovements(
  invoices: { id: bigint; invoiceDate: Date; createdAt: Date; invoiceNo: string; totalAmount: Money; status: string }[],
  payments: StatementPayment[],
): StatementMovement[] {
  return [
    ...invoices.filter(isPostedInvoice).map((invoice): StatementMovement => ({
      kind: "DOCUMENT", id: invoice.id, date: invoice.invoiceDate, createdAt: invoice.createdAt, reference: invoice.invoiceNo,
      description: "Credit invoice", debit: new Prisma.Decimal(invoice.totalAmount), credit: ZERO,
    })),
    ...paymentMovements(payments),
  ];
}

export function compareStatementMovements(a: StatementMovement, b: StatementMovement) {
  return a.date.getTime() - b.date.getTime()
    || (a.kind === b.kind ? 0 : a.kind === "DOCUMENT" ? -1 : 1)
    || a.createdAt.getTime() - b.createdAt.getTime()
    || (a.id === b.id ? 0 : a.id < b.id ? -1 : 1);
}

export function buildStatement(partyOpening: Money, movements: StatementMovement[], from: Date, to: Date) {
  const net = (sum: Prisma.Decimal, movement: StatementMovement) => sum.plus(movement.debit).minus(movement.credit);
  const openingBalance = movements.filter((movement) => movement.date.getTime() < from.getTime()).reduce(net, new Prisma.Decimal(partyOpening));
  const inRange = movements.filter((movement) => movement.date.getTime() >= from.getTime() && onOrBefore(movement.date, to)).sort(compareStatementMovements);
  const running = soaRunningBalance(openingBalance, inRange);
  const rows = running.map(({ date, reference, description, debit, credit, runningBalance }) => ({ date, reference, description, debit, credit, runningBalance }));
  return { openingBalance, rows, closingBalance: rows.length ? rows[rows.length - 1].runningBalance : openingBalance };
}

export function parseMoney(value: unknown, field = "amount"): Prisma.Decimal {
  if (typeof value !== "string" && typeof value !== "number") throw new ApiError(400, "INVALID_INPUT");
  try {
    const amount = new Prisma.Decimal(value);
    if (!amount.isFinite() || amount.lte(0) || !amount.equals(amount.toDecimalPlaces(2))) throw new ApiError(400, `INVALID_${field.toUpperCase()}`);
    return amount;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, `INVALID_${field.toUpperCase()}`);
  }
}

export function parseOptionalMoney(value: unknown): Prisma.Decimal | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" && typeof value !== "number") throw new ApiError(400, "INVALID_INPUT");
  try {
    const amount = new Prisma.Decimal(value);
    if (!amount.isFinite() || amount.isNegative() || !amount.equals(amount.toDecimalPlaces(2))) throw new ApiError(400, "INVALID_CREDIT_LIMIT");
    return amount;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "INVALID_CREDIT_LIMIT");
  }
}

export function validateAllocation(total: Prisma.Decimal, paid: Prisma.Decimal, allocation: Prisma.Decimal) {
  if (allocation.lte(0)) throw new ApiError(400, "INVALID_ALLOCATION");
  if (paid.plus(allocation).gt(total)) throw new ApiError(400, "OVERPAYMENT");
}

export function validateCreditLimit(openBalance: Prisma.Decimal, newAmount: Prisma.Decimal, creditLimit: Prisma.Decimal | null) {
  return creditLimit === null || openBalance.plus(newAmount).lte(creditLimit);
}

export function billStatus(paid: Prisma.Decimal, total: Prisma.Decimal): "UNPAID" | "PARTIAL" | "PAID" {
  if (paid.gte(total)) return "PAID";
  if (paid.gt(0)) return "PARTIAL";
  return "UNPAID";
}
