import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";

// Periods are calendar months, so company + YYYY-MM identifies the period guarded by both postings and lock/reopen.
export function fiscalPeriodLockKey(companyId: bigint, date: Date) {
  return `fiscal-period:${companyId}:${date.toISOString().slice(0, 7)}`;
}

export async function lockFiscalPeriodKey(
  tx: Prisma.TransactionClient,
  companyId: bigint,
  date: Date,
  mode: "shared" | "exclusive",
) {
  const key = fiscalPeriodLockKey(companyId, date);
  if (mode === "shared") await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))::text`;
  else await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
}

export async function lockFiscalPeriodForChange(tx: Prisma.TransactionClient, id: bigint) {
  const target = await tx.fiscalPeriod.findUnique({ where: { id }, select: { companyId: true, startDate: true } });
  if (!target) throw new ApiError(404, "NOT_FOUND");
  await lockFiscalPeriodKey(tx, target.companyId, target.startDate, "exclusive");
  await tx.$queryRaw`SELECT id FROM fiscal_periods WHERE id = ${id} FOR UPDATE`;
  const period = await tx.fiscalPeriod.findUnique({ where: { id } });
  if (!period) throw new ApiError(404, "NOT_FOUND");
  return period;
}

export async function assertPeriodOpen(
  tx: Prisma.TransactionClient,
  companyId: bigint,
  transactionDate: Date,
) {
  const date = new Date(Date.UTC(
    transactionDate.getUTCFullYear(),
    transactionDate.getUTCMonth(),
    transactionDate.getUTCDate(),
  ));
  // Held until commit, so a concurrent lock/reopen of this period waits for the posting (and vice versa).
  await lockFiscalPeriodKey(tx, companyId, date, "shared");
  const day = date.toISOString().slice(0, 10);
  // FOR SHARE reads the latest committed status; snapshot transactions fail with 40001 if it changed meanwhile.
  const periods = await tx.$queryRaw<{ status: string }[]>`
    SELECT status::text AS status FROM fiscal_periods
    WHERE company_id = ${companyId} AND start_date <= ${day}::date AND end_date >= ${day}::date
    FOR SHARE`;
  if (periods.some((period) => period.status === "LOCKED")) throw new ApiError(409, "PERIOD_LOCKED");
  return true;
}

const PENDING_APPROVAL: ("PENDING_ACCOUNTANT" | "PENDING_ADMIN")[] = ["PENDING_ACCOUNTANT", "PENDING_ADMIN"];

type ReadinessPeriod = { companyId: bigint; startDate: Date; endDate: Date };
type ReadinessDb = Pick<Prisma.TransactionClient,
  "dailyPosSale" | "cashDeposit" | "payrollRun" | "bankReconciliation" | "purchaseBill" | "companyExpense" | "partyPayment">;

/** Where-clauses for every item that must be settled before a period can be locked. */
export function periodReadinessFilters({ companyId, startDate, endDate }: ReadinessPeriod) {
  const monthEnd = new Date(endDate); monthEnd.setUTCDate(monthEnd.getUTCDate() + 1);
  const inPeriod = { gte: startDate, lt: monthEnd };
  return {
    openSales: { companyId, saleDate: inPeriod, isLocked: false },
    submittedDeposits: { companyId, depositDate: inPeriod, status: "SUBMITTED" as const },
    // Payroll approval posts and period-checks on payDate, so only drafts paying into this period block it (payMonth is ignored).
    draftPayroll: { companyId, status: "DRAFT" as const, payDate: inPeriod },
    // Any draft reconciliation whose statement range overlaps the period, not only ones fully inside it.
    draftRecon: { companyId, status: "DRAFT" as const, statementFromDate: { lte: endDate }, statementToDate: { gte: startDate } },
    pendingBills: { companyId, billDate: inPeriod, approvalStatus: { in: PENDING_APPROVAL } },
    pendingExpenses: { companyId, expenseDate: inPeriod, approvalStatus: { in: PENDING_APPROVAL } },
    pendingPayments: { companyId, paymentDate: inPeriod, approvalStatus: { in: PENDING_APPROVAL } },
  } satisfies {
    openSales: Prisma.DailyPosSaleWhereInput; submittedDeposits: Prisma.CashDepositWhereInput; draftPayroll: Prisma.PayrollRunWhereInput;
    draftRecon: Prisma.BankReconciliationWhereInput; pendingBills: Prisma.PurchaseBillWhereInput;
    pendingExpenses: Prisma.CompanyExpenseWhereInput; pendingPayments: Prisma.PartyPaymentWhereInput;
  };
}

/** Shared by the readiness report and the lock gate so both always agree on what blocks a period. */
export async function periodReadiness(db: ReadinessDb, period: ReadinessPeriod) {
  const where = periodReadinessFilters(period);
  const [openSales, submittedDeposits, draftPayroll, draftRecon, pendingBills, pendingExpenses, pendingPayments] = await Promise.all([
    db.dailyPosSale.count({ where: where.openSales }),
    db.cashDeposit.count({ where: where.submittedDeposits }),
    db.payrollRun.count({ where: where.draftPayroll }),
    db.bankReconciliation.count({ where: where.draftRecon }),
    db.purchaseBill.count({ where: where.pendingBills }),
    db.companyExpense.count({ where: where.pendingExpenses }),
    db.partyPayment.count({ where: where.pendingPayments }),
  ]);
  const pendingApprovals = pendingBills + pendingExpenses + pendingPayments;
  return { openSales, submittedDeposits, draftPayroll, draftRecon, pendingBills, pendingExpenses, pendingPayments, pendingApprovals,
    ready: openSales + submittedDeposits + draftPayroll + draftRecon + pendingApprovals === 0 };
}

export function validateFiscalDates(name: string, startDate: Date, endDate: Date) {
  if (!/^\d{4}-\d{2}$/.test(name)) throw new ApiError(400, "INVALID_PERIOD");
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime()) || startDate > endDate) {
    throw new ApiError(400, "INVALID_DATE");
  }
  const [year, month] = name.split("-").map(Number);
  const expectedStart = new Date(Date.UTC(year, month - 1, 1));
  const expectedEnd = new Date(Date.UTC(year, month, 0));
  if (startDate.getTime() !== expectedStart.getTime() || endDate.getTime() !== expectedEnd.getTime()) {
    throw new ApiError(400, "INVALID_PERIOD");
  }
}
