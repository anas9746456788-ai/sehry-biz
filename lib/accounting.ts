import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { assertBalancedJournal, billJournalLines, creditInvoiceJournalLines, expenseJournalLines, incomingArPaymentJournalLines, outgoingApPaymentJournalLines, payrollJournalLines, saleJournalLines } from "@/lib/gl-calculation";
import { assertPeriodOpen } from "@/lib/fiscal-period";

type AccountLine = {
  accountCode: string;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
  shopId?: bigint | null;
  narration: string;
};

type PostJournalInput = {
  companyId: bigint;
  entryDate: Date;
  refTable: string;
  refId: bigint;
  description: string;
  postedBy: bigint;
  lines: AccountLine[];
  isReversal?: boolean;
  reversedEntryId?: bigint;
};

const journalSelect = {
  id: true, voucherNo: true, companyId: true, entryDate: true, refTable: true, refId: true,
  description: true, isReversal: true, reversedEntryId: true, isLocked: true, postedBy: true, createdAt: true,
} satisfies Prisma.JournalEntrySelect;

async function nextVoucherNo(tx: Prisma.TransactionClient, entryDate: Date, reversal: boolean) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(22122022)::text`;
  const year = entryDate.getUTCFullYear().toString();
  const prefix = reversal ? "RV" : "JV";
  const pattern = `^${prefix}-${year}-[0-9]{6,}$`;
  const rows = await tx.$queryRaw<{ max_code: string }[]>`
    SELECT COALESCE(MAX(SUBSTRING(voucher_no FROM 9)::bigint), 0)::text AS max_code
    FROM journal_entries
    WHERE voucher_no LIKE ${`${prefix}-${year}-%`} AND voucher_no ~ ${pattern}`;
  const next = BigInt(rows[0].max_code) + BigInt(1);
  if (next > BigInt("999999999999999999999")) throw new ApiError(409, "VOUCHER_EXHAUSTED");
  return `${prefix}-${year}-${next.toString().padStart(6, "0")}`;
}

export async function postJournal(tx: Prisma.TransactionClient, input: PostJournalInput) {
  await assertPeriodOpen(tx, input.companyId, input.entryDate);
  const totals = assertBalancedJournal(input.lines);
  const activeLines = input.lines.filter((item) => !item.debit.isZero() || !item.credit.isZero());
  const voucherNo = await nextVoucherNo(tx, input.entryDate, input.isReversal ?? false);
  const existing = await tx.journalEntry.findFirst({
    where: { refTable: input.refTable, refId: input.refId, isReversal: input.isReversal ?? false },
    select: journalSelect,
  });
  if (existing) throw new ApiError(409, "JOURNAL_ALREADY_POSTED");
  const codes = [...new Set(activeLines.map((entry) => entry.accountCode))];
  const accounts = await tx.chartOfAccount.findMany({
    where: { accountCode: { in: codes }, isActive: true }, select: { id: true, accountCode: true },
  });
  if (accounts.length !== codes.length) throw new ApiError(409, "GL_ACCOUNT_REQUIRED");
  const accountIds = new Map(accounts.map((account) => [account.accountCode, account.id]));
  const shopIds = [...new Set(activeLines.flatMap((entry) => entry.shopId ? [entry.shopId] : []))];
  if (shopIds.length) {
    const shops = await tx.shop.findMany({ where: { id: { in: shopIds }, companyId: input.companyId }, select: { id: true } });
    if (shops.length !== shopIds.length) throw new ApiError(409, "INVALID_GL_COST_CENTER");
  }
  const draft = await tx.journalEntry.create({
    data: {
      voucherNo, companyId: input.companyId, entryDate: input.entryDate, refTable: input.refTable, refId: input.refId,
      description: input.description, postedBy: input.postedBy, isReversal: input.isReversal ?? false,
      reversedEntryId: input.reversedEntryId ?? null, isLocked: false,
      lines: { create: activeLines.map((item) => ({
        accountId: accountIds.get(item.accountCode)!, shopId: item.shopId ?? null,
        debit: item.debit, credit: item.credit, narration: item.narration,
      })) },
    },
    select: { id: true },
  });
  const entry = await tx.journalEntry.update({
    where: { id: draft.id }, data: { isLocked: true }, include: { lines: { include: { account: true } } },
  });
  await tx.auditLog.create({ data: {
    userId: input.postedBy, tableName: "journal_entries", recordId: entry.id, action: input.isReversal ? "REVERSE" : "POST",
    newValuesJson: {
      voucherNo, companyId: input.companyId.toString(), refTable: input.refTable, refId: input.refId.toString(),
      entryDate: input.entryDate.toISOString(), debit: totals.debit.toFixed(2), credit: totals.credit.toFixed(2),
      reversedEntryId: input.reversedEntryId?.toString() ?? null,
    },
  } });
  return entry;
}

export async function postSale(tx: Prisma.TransactionClient, saleId: bigint, postedBy: bigint) {
  const sale = await tx.dailyPosSale.findUnique({ where: { id: saleId }, select: {
    id: true, companyId: true, shopId: true, saleDate: true, cashAmt: true, totalGross: true, outputVat: true,
    totalMdrFee: true, mdrInputVat: true, netSettlement: true, cashVariance: true, isLocked: true,
    channelBreakdowns: { select: { netReceivable: true, commissionAmount: true, salesChannel: { select: { channelType: true } } } },
  } });
  if (!sale) throw new ApiError(404, "NOT_FOUND");
  if (!sale.isLocked) throw new ApiError(409, "SOURCE_NOT_LOCKED");
  return postJournal(tx, { companyId: sale.companyId, entryDate: sale.saleDate, refTable: "daily_pos_sales",
    refId: sale.id, description: "Daily POS sales", postedBy, lines: saleJournalLines(sale) });
}

export async function postBill(tx: Prisma.TransactionClient, billId: bigint, postedBy: bigint) {
  const bill = await tx.purchaseBill.findUnique({ where: { id: billId }, select: {
    id: true, companyId: true, shopId: true, billDate: true, amountExclTax: true, taxAmount: true,
    totalAmount: true, paymentMethod: true, isLocked: true,
  } });
  if (!bill) throw new ApiError(404, "NOT_FOUND");
  if (!bill.isLocked) throw new ApiError(409, "SOURCE_NOT_LOCKED");
  return postJournal(tx, { companyId: bill.companyId, entryDate: bill.billDate, refTable: "purchase_bills",
    refId: bill.id, description: "Purchase tax bill", postedBy, lines: billJournalLines(bill) });
}

export async function postExpense(tx: Prisma.TransactionClient, expenseId: bigint, postedBy: bigint) {
  const expense = await tx.companyExpense.findUnique({ where: { id: expenseId }, select: {
    id: true, companyId: true, shopId: true, expenseDate: true, amountExclVat: true, vatAmount: true,
    totalAmount: true, paymentMethod: true, isLocked: true, category: { select: { coaAccount: { select: { accountCode: true } } } },
  } });
  if (!expense) throw new ApiError(404, "NOT_FOUND");
  if (!expense.isLocked) throw new ApiError(409, "SOURCE_NOT_LOCKED");
  return postJournal(tx, {
    companyId: expense.companyId, entryDate: expense.expenseDate, refTable: "company_expenses", refId: expense.id,
    description: "Expense voucher", postedBy,
    lines: expenseJournalLines({ ...expense, categoryAccountCode: expense.category.coaAccount.accountCode }),
  });
}

export async function postPayroll(tx: Prisma.TransactionClient, payrollRunId: bigint, postedBy: bigint) {
  const run = await tx.payrollRun.findUnique({ where: { id: payrollRunId }, select: {
    id: true, companyId: true, payDate: true, status: true, salarySlips: { select: {
      shopId: true, grossSalary: true, gosiDeduction: true, unpaidLeaveDeduction: true, advanceDeduction: true,
      statutoryDeductionArt91: true, otherDeductions: true, netSalary: true,
      gosiEmployeeShare: true, gosiEmployerShare: true,
    } },
  } });
  if (!run) throw new ApiError(404, "NOT_FOUND");
  if (run.status !== "APPROVED" || !run.salarySlips.length) throw new ApiError(409, "SOURCE_NOT_LOCKED");
  return postJournal(tx, {
    companyId: run.companyId, entryDate: run.payDate, refTable: "payroll_runs", refId: run.id,
    description: "Approved payroll", postedBy, lines: payrollJournalLines(run.salarySlips),
  });
}

export async function postCreditInvoice(tx: Prisma.TransactionClient, invoiceId: bigint, postedBy: bigint) {
  const invoice = await tx.creditInvoice.findUnique({ where: { id: invoiceId }, select: {
    id: true, companyId: true, shopId: true, invoiceDate: true, subtotal: true, vatAmount: true, totalAmount: true,
  } });
  if (!invoice) throw new ApiError(404, "NOT_FOUND");
  return postJournal(tx, {
    companyId: invoice.companyId, entryDate: invoice.invoiceDate, refTable: "credit_invoices", refId: invoice.id,
    description: "Corporate credit invoice", postedBy,
    lines: creditInvoiceJournalLines(invoice),
  });
}

export async function postPartyPayment(tx: Prisma.TransactionClient, paymentId: bigint, postedBy: bigint) {
  const payment = await tx.partyPayment.findUnique({ where: { id: paymentId }, select: {
    id: true, companyId: true, shopId: true, paymentDate: true, amount: true, paymentMethod: true, direction: true,
  } });
  if (!payment) throw new ApiError(404, "NOT_FOUND");
  return postJournal(tx, {
    companyId: payment.companyId, entryDate: payment.paymentDate,
    refTable: "party_payments", refId: payment.id,
    description: payment.direction === "OUTGOING_AP" ? "Supplier payable payment" : "Credit customer collection",
    postedBy,
    lines: payment.direction === "OUTGOING_AP"
      ? outgoingApPaymentJournalLines(payment)
      : incomingArPaymentJournalLines(payment),
  });
}

export async function reverseJournal(
  tx: Prisma.TransactionClient,
  entryId: bigint,
  postedBy: bigint,
  entryDate: Date,
  description: string,
) {
  const rows = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM journal_entries WHERE id = ${entryId} FOR UPDATE`;
  if (!rows.length) throw new ApiError(404, "NOT_FOUND");
  const original = await tx.journalEntry.findUnique({
    where: { id: entryId }, include: { lines: { include: { account: { select: { accountCode: true } } } } },
  });
  if (!original?.isLocked) throw new ApiError(409, "JOURNAL_NOT_LOCKED");
  if (original.isReversal) throw new ApiError(409, "REVERSAL_CANNOT_BE_REVERSED");
  if (original.refTable === "channel_settlements" || original.refTable === "cash_deposits" ||
    (original.refTable === "daily_pos_sales" && await tx.channelSettlementAllocation.count({
      where: { breakdown: { dailySaleId: original.refId } },
    }))) throw new ApiError(409, "SETTLED_SOURCE_IMMUTABLE");
  const prior = await tx.journalEntry.findFirst({ where: { reversedEntryId: entryId }, select: { id: true } });
  if (prior) throw new ApiError(409, "JOURNAL_ALREADY_REVERSED");
  const entry = await postJournal(tx, {
    companyId: original.companyId, entryDate, refTable: "journal_entry_reversals", refId: original.id,
    description, postedBy, isReversal: true, reversedEntryId: original.id,
    lines: original.lines.map((item) => ({
      accountCode: item.account.accountCode, debit: item.credit, credit: item.debit,
      shopId: item.shopId, narration: `Reversal: ${item.narration ?? original.voucherNo}`,
    })),
  });
  await tx.auditLog.create({ data: {
    userId: postedBy, tableName: "journal_entries", recordId: original.id, action: "CREDIT_NOTE",
    oldValuesJson: { voucherNo: original.voucherNo },
    newValuesJson: { reversalId: entry.id.toString(), reversalVoucherNo: entry.voucherNo, entryDate: entryDate.toISOString() },
  } });
  return entry;
}

export async function pendingAccountingCounts(
  tx: Prisma.TransactionClient,
  companyIds?: bigint[],
): Promise<{ sales: number; bills: number; expenses: number; payroll: number; total: number }> {
  const companyScope = companyPredicate(companyIds);
  const [counts] = await tx.$queryRaw<{ sales: bigint; bills: bigint; expenses: bigint; payroll: bigint }[]>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM daily_pos_sales source
        WHERE source.is_locked = TRUE ${companyScope}
          AND NOT EXISTS (SELECT 1 FROM journal_entries journal
            WHERE journal.ref_table = 'daily_pos_sales' AND journal.ref_id = source.id AND journal.is_reversal = FALSE)) AS sales,
      (SELECT COUNT(*) FROM purchase_bills source
        WHERE source.is_locked = TRUE ${companyScope}
          AND NOT EXISTS (SELECT 1 FROM journal_entries journal
            WHERE journal.ref_table = 'purchase_bills' AND journal.ref_id = source.id AND journal.is_reversal = FALSE)) AS bills,
      (SELECT COUNT(*) FROM company_expenses source
        WHERE source.is_locked = TRUE ${companyScope}
          AND NOT EXISTS (SELECT 1 FROM journal_entries journal
            WHERE journal.ref_table = 'company_expenses' AND journal.ref_id = source.id AND journal.is_reversal = FALSE)) AS expenses,
      (SELECT COUNT(*) FROM payroll_runs source
        WHERE source.status = 'APPROVED' ${companyScope}
          AND NOT EXISTS (SELECT 1 FROM journal_entries journal
            WHERE journal.ref_table = 'payroll_runs' AND journal.ref_id = source.id AND journal.is_reversal = FALSE)) AS payroll
  `);
  const sales = Number(counts.sales);
  const bills = Number(counts.bills);
  const expenses = Number(counts.expenses);
  const payroll = Number(counts.payroll);
  const result = {
    sales,
    bills,
    expenses,
    payroll,
    total: 0,
  };
  result.total = result.sales + result.bills + result.expenses + result.payroll;
  return result;
}

function companyPredicate(companyIds: bigint[] | undefined): Prisma.Sql {
  if (companyIds === undefined) return Prisma.empty;
  if (!companyIds.length) return Prisma.sql`AND FALSE`;
  return Prisma.sql`AND source.company_id IN (${Prisma.join(companyIds)})`;
}

type SyncResult = { posted: number; sources: { sales: number; bills: number; expenses: number; payroll: number } };

export async function syncPendingPostings(
  tx: Prisma.TransactionClient,
  postedBy: bigint,
  companyIds?: bigint[],
  limit = 50,
): Promise<SyncResult> {
  const pending = await pendingAccountingCounts(tx, companyIds);
  if (!pending.total) return { posted: 0, sources: { sales: 0, bills: 0, expenses: 0, payroll: 0 } };
  const companyScope = companyPredicate(companyIds);
  const [sales, bills, expenses, payroll] = await Promise.all([
    tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`SELECT source.id FROM daily_pos_sales source
      WHERE source.is_locked = TRUE ${companyScope}
        AND NOT EXISTS (SELECT 1 FROM journal_entries journal
          WHERE journal.ref_table = 'daily_pos_sales' AND journal.ref_id = source.id AND journal.is_reversal = FALSE)
      ORDER BY source.id ASC LIMIT ${limit}`),
    tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`SELECT source.id FROM purchase_bills source
      WHERE source.is_locked = TRUE ${companyScope}
        AND NOT EXISTS (SELECT 1 FROM journal_entries journal
          WHERE journal.ref_table = 'purchase_bills' AND journal.ref_id = source.id AND journal.is_reversal = FALSE)
      ORDER BY source.id ASC LIMIT ${limit}`),
    tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`SELECT source.id FROM company_expenses source
      WHERE source.is_locked = TRUE ${companyScope}
        AND NOT EXISTS (SELECT 1 FROM journal_entries journal
          WHERE journal.ref_table = 'company_expenses' AND journal.ref_id = source.id AND journal.is_reversal = FALSE)
      ORDER BY source.id ASC LIMIT ${limit}`),
    tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`SELECT source.id FROM payroll_runs source
      WHERE source.status = 'APPROVED' ${companyScope}
        AND NOT EXISTS (SELECT 1 FROM journal_entries journal
          WHERE journal.ref_table = 'payroll_runs' AND journal.ref_id = source.id AND journal.is_reversal = FALSE)
      ORDER BY source.id ASC LIMIT ${limit}`),
  ]);
  const result: SyncResult = { posted: 0, sources: { sales: 0, bills: 0, expenses: 0, payroll: 0 } };
  const postRows = async (
    table: keyof SyncResult["sources"],
    tableName: string,
    rows: { id: bigint }[],
    lockSql: (id: bigint) => Promise<unknown>,
    poster: (id: bigint) => Promise<unknown>,
  ) => {
    for (const row of rows) {
      await lockSql(row.id);
      if (await tx.journalEntry.findFirst({
        where: { refTable: tableName, refId: row.id, isReversal: false }, select: { id: true },
      })) continue;
      await poster(row.id);
      result.posted += 1;
      result.sources[table] += 1;
      if (result.posted >= limit) return;
    }
  };
  await postRows("sales", "daily_pos_sales", sales,
    (id) => tx.$queryRaw`SELECT id FROM daily_pos_sales WHERE id = ${id} FOR UPDATE`,
    (id) => postSale(tx, id, postedBy));
  if (result.posted < limit) await postRows("bills", "purchase_bills", bills,
    (id) => tx.$queryRaw`SELECT id FROM purchase_bills WHERE id = ${id} FOR UPDATE`,
    (id) => postBill(tx, id, postedBy));
  if (result.posted < limit) await postRows("expenses", "company_expenses", expenses,
    (id) => tx.$queryRaw`SELECT id FROM company_expenses WHERE id = ${id} FOR UPDATE`,
    (id) => postExpense(tx, id, postedBy));
  if (result.posted < limit) await postRows("payroll", "payroll_runs", payroll,
    (id) => tx.$queryRaw`SELECT id FROM payroll_runs WHERE id = ${id} FOR UPDATE`,
    (id) => postPayroll(tx, id, postedBy));
  return result;
}

