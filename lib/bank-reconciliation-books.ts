import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { assertCompanyAccess, type SessionUser } from "@/lib/auth";
import {
  BOOK_SOURCE_TABLES, assertReconDraft, bookMovement, documentSourceTypeForTable, isBookSourceType, isMatchableJournalTable,
  verifiedClearedBalance, verifyBookMatch, type BookDirection, type BookSourceType, type DocumentSourceType, type ResolvedBookSource,
} from "@/lib/bank-reconciliation";

type Db = Prisma.TransactionClient;
const ZERO = new Prisma.Decimal(0);

/**
 * Shared parent row-lock protocol: every mutating reconciliation transition must call this first inside its
 * transaction. The FOR UPDATE lock serialises concurrent imports/matches/fees/finalizations, and DRAFT is checked
 * only after the lock is held so a request that loses the race to finalization fails with 409.
 */
export async function lockDraftReconciliation(tx: Db, id: bigint, user: SessionUser) {
  const rows = await tx.$queryRaw<{ company_id: bigint; status: string }[]>`
    SELECT company_id, status::text AS status FROM bank_reconciliations WHERE id = ${id} FOR UPDATE`;
  if (!rows.length) throw new ApiError(404, "NOT_FOUND");
  assertCompanyAccess(user, BigInt(rows[0].company_id));
  assertReconDraft(rows[0].status);
  return tx.bankReconciliation.findUniqueOrThrow({ where: { id }, include: { bankAccount: true, lines: true } });
}

/** The bank account's linked GL account, falling back to the system bank account 1020 every bank posting uses. */
export async function resolveBankGlAccountId(db: Db, bankAccount: { glAccountId: bigint | null }) {
  if (bankAccount.glAccountId) return bankAccount.glAccountId;
  const account = await db.chartOfAccount.findFirst({ where: { accountCode: "1020" }, select: { id: true } });
  if (!account) throw new ApiError(409, "BANK_GL_REQUIRED");
  return account.id;
}

async function journalState(db: Db, entry: { id: bigint; isLocked: boolean; isReversal: boolean }, lock: boolean) {
  if (lock) await db.$queryRaw`SELECT id FROM journal_entries WHERE id = ${entry.id} FOR UPDATE`;
  const reversed = (await db.journalEntry.count({ where: { reversedEntryId: entry.id } })) > 0;
  return { isLocked: entry.isLocked, isReversal: entry.isReversal, reversed };
}

async function documentSource(db: Db, type: DocumentSourceType, id: bigint) {
  switch (type) {
    case "CASH_DEPOSIT": {
      const row = await db.cashDeposit.findUnique({ where: { id }, select: { companyId: true, status: true } });
      return row && { companyId: row.companyId, approved: row.status === "VERIFIED" };
    }
    case "CHANNEL_SETTLEMENT": {
      const row = await db.channelSettlement.findUnique({ where: { id }, select: { companyId: true, paymentDestination: true } });
      return row && { companyId: row.companyId, approved: row.paymentDestination === "BANK" };
    }
    case "PARTY_PAYMENT": {
      const row = await db.partyPayment.findUnique({ where: { id }, select: { companyId: true, approvalStatus: true } });
      return row && { companyId: row.companyId, approved: row.approvalStatus === "APPROVED" };
    }
    case "BANK_EXPENSE": {
      const row = await db.companyExpense.findUnique({ where: { id }, select: { companyId: true, approvalStatus: true, isLocked: true } });
      return row && { companyId: row.companyId, approved: row.approvalStatus === "APPROVED" && row.isLocked };
    }
  }
}

/** Resolves a caller-supplied source server-side; `lock` row-locks its journal entry so it cannot be reversed or double-matched concurrently. */
export async function resolveBookSource(db: Db, sourceType: string, sourceId: string, bankGlAccountId: bigint, lock = false): Promise<ResolvedBookSource | null> {
  if (!isBookSourceType(sourceType)) throw new ApiError(400, "INVALID_SOURCE_TYPE");
  if (!/^[1-9]\d{0,18}$/.test(sourceId)) return null;
  const id = BigInt(sourceId);
  if (sourceType === "JOURNAL_LINE") {
    const line = await db.journalEntryLine.findUnique({ where: { id }, select: { accountId: true, debit: true, credit: true,
      journalEntry: { select: { id: true, companyId: true, isLocked: true, isReversal: true, refTable: true } } } });
    if (!line || !isMatchableJournalTable(line.journalEntry.refTable)) return null;
    return { companyId: line.journalEntry.companyId, approved: true, journal: await journalState(db, line.journalEntry, lock),
      bankMovement: line.accountId === bankGlAccountId ? line.debit.minus(line.credit) : null };
  }
  const source = await documentSource(db, sourceType, id);
  if (!source) return null;
  const entry = await db.journalEntry.findFirst({ where: { refTable: BOOK_SOURCE_TABLES[sourceType], refId: id, isReversal: false },
    select: { id: true, companyId: true, isLocked: true, isReversal: true, lines: { where: { accountId: bankGlAccountId }, select: { debit: true, credit: true } } } });
  if (!entry || entry.companyId !== source.companyId) return { ...source, journal: null, bankMovement: null };
  return { ...source, journal: await journalState(db, entry, lock),
    bankMovement: entry.lines.length ? entry.lines.reduce((sum, item) => sum.plus(item.debit).minus(item.credit), ZERO) : null };
}

/** Bank fee adjustments are verified through the journal they posted (matchedJournalLineId stores its entry id). */
export async function resolveFeeAdjustment(db: Db, line: { id: bigint; matchedJournalLineId: string | null }, bankGlAccountId: bigint): Promise<ResolvedBookSource | null> {
  if (!line.matchedJournalLineId || !/^[1-9]\d{0,18}$/.test(line.matchedJournalLineId)) return null;
  const entry = await db.journalEntry.findUnique({ where: { id: BigInt(line.matchedJournalLineId) },
    select: { id: true, companyId: true, isLocked: true, isReversal: true, refTable: true, refId: true, lines: { where: { accountId: bankGlAccountId }, select: { debit: true, credit: true } } } });
  if (!entry || entry.refTable !== "bank_statement_lines" || entry.refId !== line.id) return null;
  return { companyId: entry.companyId, approved: true, journal: await journalState(db, entry, true),
    bankMovement: entry.lines.length ? entry.lines.reduce((sum, item) => sum.plus(item.debit).minus(item.credit), ZERO) : null };
}

/** True when the source is already matched on another active statement line in any reconciliation. */
export async function isSourceMatchedElsewhere(db: Db, sourceType: string, sourceId: string, exceptLineId: bigint) {
  return Boolean(await db.bankStatementLine.findFirst({ where: { matchedSourceType: sourceType, matchedSourceId: sourceId,
    matchStatus: { in: ["MATCHED", "ADJUSTED"] }, id: { not: exceptLineId } }, select: { id: true } }));
}

/** Resolves and fully verifies a requested match inside the locked transaction; returns the verified signed bank movement. */
export async function verifyRequestedMatch(
  tx: Db,
  recon: { companyId: bigint; bankAccount: { glAccountId: bigint | null } },
  line: { id: bigint; debitAmount: Prisma.Decimal; creditAmount: Prisma.Decimal },
  sourceType: string,
  sourceId: string,
) {
  const bankGlAccountId = await resolveBankGlAccountId(tx, recon.bankAccount);
  const source = await resolveBookSource(tx, sourceType, sourceId, bankGlAccountId, true);
  return verifyBookMatch(line, source, { companyId: recon.companyId, alreadyMatched: await isSourceMatchedElsewhere(tx, sourceType, sourceId, line.id) });
}

/**
 * Finalization gate: re-verifies every matched/adjusted line against its live book source and returns the cleared
 * balance built from verified book movements. Any invalid match fails with 409; an unreconciled balance with 400.
 */
export async function verifyReconciliationForFinalize(
  tx: Db,
  recon: { companyId: bigint; statementOpeningBalance: Prisma.Decimal; statementClosingBalance: Prisma.Decimal; bankAccount: { glAccountId: bigint | null };
    lines: { id: bigint; matchStatus: string; matchedSourceType: string | null; matchedSourceId: string | null; matchedJournalLineId: string | null; debitAmount: Prisma.Decimal; creditAmount: Prisma.Decimal }[] },
) {
  const bankGlAccountId = await resolveBankGlAccountId(tx, recon.bankAccount);
  const verifiedMovements: Prisma.Decimal[] = [];
  for (const line of recon.lines.filter((item) => item.matchStatus !== "UNMATCHED").sort((a, b) => (a.id < b.id ? -1 : 1))) {
    try {
      const source = line.matchStatus === "ADJUSTED"
        ? await resolveFeeAdjustment(tx, line, bankGlAccountId)
        : await resolveBookSource(tx, line.matchedSourceType ?? "", line.matchedSourceId ?? "", bankGlAccountId, true);
      const alreadyMatched = line.matchStatus === "MATCHED" && await isSourceMatchedElsewhere(tx, line.matchedSourceType ?? "", line.matchedSourceId ?? "", line.id);
      verifiedMovements.push(verifyBookMatch(line, source, { companyId: recon.companyId, alreadyMatched }));
    } catch (error) {
      if (error instanceof ApiError) throw new ApiError(409, "MATCH_NOT_VERIFIED");
      throw error;
    }
  }
  const { cleared, difference } = verifiedClearedBalance(recon.statementOpeningBalance, recon.statementClosingBalance, verifiedMovements);
  if (!difference.isZero()) throw new ApiError(400, "RECON_NOT_ZERO");
  return cleared;
}

export async function refreshReconciliationTotals(tx: Db, id: bigint) {
  const recon = await tx.bankReconciliation.findUniqueOrThrow({ where: { id }, include: { lines: true } });
  const matchedNet = recon.lines.filter((item) => item.matchStatus !== "UNMATCHED")
    .reduce((sum, item) => sum.plus(item.creditAmount).minus(item.debitAmount), ZERO);
  const cleared = recon.statementOpeningBalance.plus(matchedNet);
  await tx.bankReconciliation.update({ where: { id }, data: { bookClosingBalance: cleared, differenceAmount: recon.statementClosingBalance.minus(cleared) } });
}

export type BookCandidate = { sourceType: BookSourceType; sourceId: string; txnDate: Date; referenceNo: string | null; amount: Prisma.Decimal; direction: BookDirection; description: string };

/** Posted, unreversed, unmatched movements on the reconciliation's bank GL account within the statement period. */
export async function listBookCandidates(
  db: Db,
  recon: { companyId: bigint; statementFromDate: Date; statementToDate: Date; bankAccount: { glAccountId: bigint | null } },
): Promise<BookCandidate[]> {
  const bankGlAccountId = await resolveBankGlAccountId(db, recon.bankAccount);
  const end = new Date(recon.statementToDate); end.setUTCDate(end.getUTCDate() + 1);
  const lines = await db.journalEntryLine.findMany({
    where: { accountId: bankGlAccountId, journalEntry: { companyId: recon.companyId, entryDate: { gte: recon.statementFromDate, lt: end }, isReversal: false, isLocked: true } },
    select: { id: true, debit: true, credit: true, journalEntry: { select: { id: true, entryDate: true, refTable: true, refId: true, voucherNo: true } } },
  });
  const reversed = new Set((await db.journalEntry.findMany({ where: { reversedEntryId: { in: [...new Set(lines.map((line) => line.journalEntry.id))] } },
    select: { reversedEntryId: true } })).map((row) => row.reversedEntryId?.toString()));
  const grouped = new Map<string, BookCandidate & { net: Prisma.Decimal }>();
  for (const line of lines) {
    const entry = line.journalEntry;
    if (reversed.has(entry.id.toString())) continue;
    const documentType = documentSourceTypeForTable(entry.refTable);
    if (!documentType && !isMatchableJournalTable(entry.refTable)) continue;
    const sourceType: BookSourceType = documentType ?? "JOURNAL_LINE";
    const sourceId = (documentType ? entry.refId : line.id).toString();
    const key = `${sourceType}:${sourceId}`;
    const current = grouped.get(key) ?? { sourceType, sourceId, txnDate: entry.entryDate, referenceNo: entry.voucherNo, amount: ZERO, direction: "IN" as const, description: entry.refTable, net: ZERO };
    current.net = current.net.plus(line.debit).minus(line.credit);
    grouped.set(key, current);
  }
  const idsOf = (type: DocumentSourceType) => [...grouped.values()].filter((item) => item.sourceType === type).map((item) => BigInt(item.sourceId));
  const [deposits, settlements, payments, expenses, matched] = await Promise.all([
    db.cashDeposit.findMany({ where: { id: { in: idsOf("CASH_DEPOSIT") }, companyId: recon.companyId, status: "VERIFIED" }, select: { id: true, referenceNo: true } }),
    db.channelSettlement.findMany({ where: { id: { in: idsOf("CHANNEL_SETTLEMENT") }, companyId: recon.companyId, paymentDestination: "BANK" }, select: { id: true, driverOrRefName: true } }),
    db.partyPayment.findMany({ where: { id: { in: idsOf("PARTY_PAYMENT") }, companyId: recon.companyId, approvalStatus: "APPROVED" }, select: { id: true, referenceNo: true } }),
    db.companyExpense.findMany({ where: { id: { in: idsOf("BANK_EXPENSE") }, companyId: recon.companyId, approvalStatus: "APPROVED", isLocked: true }, select: { id: true, refNo: true, expenseCode: true } }),
    db.bankStatementLine.findMany({ where: { matchStatus: { in: ["MATCHED", "ADJUSTED"] }, matchedSourceId: { in: [...grouped.values()].map((item) => item.sourceId) } }, select: { matchedSourceType: true, matchedSourceId: true } }),
  ]);
  const documents = new Map<string, { referenceNo: string | null; description: string }>([
    ...deposits.map((row) => [`CASH_DEPOSIT:${row.id}`, { referenceNo: row.referenceNo, description: "Verified cash deposit" }] as const),
    ...settlements.map((row) => [`CHANNEL_SETTLEMENT:${row.id}`, { referenceNo: row.driverOrRefName, description: "Bank settlement" }] as const),
    ...payments.map((row) => [`PARTY_PAYMENT:${row.id}`, { referenceNo: row.referenceNo, description: "Party payment" }] as const),
    ...expenses.map((row) => [`BANK_EXPENSE:${row.id}`, { referenceNo: row.refNo, description: row.expenseCode }] as const),
  ]);
  const matchedKeys = new Set(matched.map((row) => `${row.matchedSourceType}:${row.matchedSourceId}`));
  const result: BookCandidate[] = [];
  for (const [key, item] of grouped) {
    if (item.net.isZero() || matchedKeys.has(key)) continue;
    const document = documents.get(key);
    if (item.sourceType !== "JOURNAL_LINE" && !document) continue;
    const movement = bookMovement(item.net);
    result.push({ sourceType: item.sourceType, sourceId: item.sourceId, txnDate: item.txnDate,
      referenceNo: document ? document.referenceNo : item.referenceNo, description: document ? document.description : item.description,
      amount: movement.amount, direction: movement.direction });
  }
  return result.sort((a, b) => a.txnDate.getTime() - b.txnDate.getTime() || a.sourceType.localeCompare(b.sourceType) || a.sourceId.localeCompare(b.sourceId));
}
