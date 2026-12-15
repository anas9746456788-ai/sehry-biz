import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";

export type StatementLineInput = {
  txnDate: Date;
  description: string;
  referenceNo: string | null;
  debitAmount: Prisma.Decimal;
  creditAmount: Prisma.Decimal;
};

export function reconciliationDifference(
  statementClosing: Prisma.Decimal | string,
  clearedBook: Prisma.Decimal | string,
): Prisma.Decimal {
  return new Prisma.Decimal(statementClosing).minus(new Prisma.Decimal(clearedBook));
}

export function parseCsvStatement(csv: string): StatementLineInput[] {
  if (!csv || csv.length > 2_000_000) throw new ApiError(400, "INVALID_CSV");
  const rows = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter((row) => row.trim());
  if (rows.length < 2 || rows.length > 10001) throw new ApiError(400, "INVALID_CSV");
  const parseRow = (row: string) => {
    const cells: string[] = [];
    let current = "", quoted = false;
    for (let i = 0; i < row.length; i++) {
      const char = row[i];
      if (char === '"') {
        if (quoted && row[i + 1] === '"') { current += '"'; i++; }
        else quoted = !quoted;
      } else if (char === "," && !quoted) { cells.push(current.trim()); current = ""; }
      else current += char;
    }
    if (quoted) throw new ApiError(400, "INVALID_CSV");
    cells.push(current.trim());
    return cells;
  };
  const headers = parseRow(rows[0]).map((header) => header.toLowerCase().replace(/[^a-z]/g, ""));
  const index = (names: string[]) => headers.findIndex((header) => names.includes(header));
  const dateIndex = index(["date", "txndate", "transactiondate"]);
  const descriptionIndex = index(["description", "details", "narration"]);
  const referenceIndex = index(["reference", "referenceno", "ref"]);
  const debitIndex = index(["debit", "debitamount", "moneyout"]);
  const creditIndex = index(["credit", "creditamount", "moneyin"]);
  if (dateIndex < 0 || descriptionIndex < 0 || (debitIndex < 0 && creditIndex < 0)) throw new ApiError(400, "INVALID_CSV");
  return rows.slice(1).map((row) => {
    const cells = parseRow(row);
    const dateText = cells[dateIndex] ?? "";
    const date = /^\d{4}-\d{2}-\d{2}$/.test(dateText)
      ? new Date(`${dateText}T00:00:00.000Z`)
      : new Date(dateText);
    if (!Number.isFinite(date.getTime())) throw new ApiError(400, "INVALID_CSV");
    const debitText = debitIndex >= 0 ? (cells[debitIndex] ?? "0").replace(/,/g, "") : "0";
    const creditText = creditIndex >= 0 ? (cells[creditIndex] ?? "0").replace(/,/g, "") : "0";
    let debit: Prisma.Decimal, credit: Prisma.Decimal;
    try {
      debit = new Prisma.Decimal(debitText || "0");
      credit = new Prisma.Decimal(creditText || "0");
    } catch { throw new ApiError(400, "INVALID_CSV"); }
    if (!debit.isFinite() || !credit.isFinite() || debit.isNegative() || credit.isNegative() ||
        (!debit.isZero() && !credit.isZero())) throw new ApiError(400, "INVALID_CSV");
    if (debit.greaterThan("9999999999999.99") || credit.greaterThan("9999999999999.99")) throw new ApiError(400, "INVALID_CSV");
    return {
      txnDate: date,
      description: (cells[descriptionIndex] ?? "").slice(0, 500),
      referenceNo: referenceIndex >= 0 ? (cells[referenceIndex] ?? "").slice(0, 100) || null : null,
      debitAmount: debit, creditAmount: credit,
    };
  });
}

export function smartMatchScore(
  line: { txnDate: Date; description: string; referenceNo: string | null; debitAmount: Prisma.Decimal; creditAmount: Prisma.Decimal },
  item: { txnDate: Date; referenceNo: string | null; amount: Prisma.Decimal },
) {
  const lineAmount = line.debitAmount.gt(0) ? line.debitAmount : line.creditAmount;
  if (!lineAmount.equals(item.amount)) return 0;
  let score = 20;
  const dayDistance = Math.abs(line.txnDate.getTime() - item.txnDate.getTime()) / 86400000;
  if (dayDistance <= 3) score += 30;
  else if (dayDistance <= 7) score += 15;
  if (line.referenceNo && item.referenceNo && line.referenceNo.trim().toLowerCase() === item.referenceNo.trim().toLowerCase()) score += 50;
  else if (line.referenceNo && item.referenceNo &&
    line.referenceNo.toLowerCase().includes(item.referenceNo.toLowerCase())) score += 25;
  return score;
}

export const BOOK_SOURCE_TABLES = {
  CASH_DEPOSIT: "cash_deposits",
  CHANNEL_SETTLEMENT: "channel_settlements",
  PARTY_PAYMENT: "party_payments",
  BANK_EXPENSE: "company_expenses",
} as const;
export type DocumentSourceType = keyof typeof BOOK_SOURCE_TABLES;
export type BookSourceType = DocumentSourceType | "JOURNAL_LINE";
export type BookDirection = "IN" | "OUT";

export function isBookSourceType(value: string): value is BookSourceType {
  return value === "JOURNAL_LINE" || Object.hasOwn(BOOK_SOURCE_TABLES, value);
}

export function documentSourceTypeForTable(refTable: string): DocumentSourceType | null {
  return (Object.keys(BOOK_SOURCE_TABLES) as DocumentSourceType[]).find((type) => BOOK_SOURCE_TABLES[type] === refTable) ?? null;
}

// Document-backed journals are matched through their document; fee adjustments and reversals are never matchable as raw lines.
export function isMatchableJournalTable(refTable: string) {
  return !documentSourceTypeForTable(refTable) && refTable !== "bank_statement_lines" && refTable !== "journal_entry_reversals";
}

export type ResolvedBookSource = {
  companyId: bigint;
  /** Source-document workflow state is final (verified / approved / locked). */
  approved: boolean;
  journal: { isLocked: boolean; isReversal: boolean; reversed: boolean } | null;
  /** Net (debit - credit) posted to the reconciliation's bank GL account; null when the source never touched it. */
  bankMovement: Prisma.Decimal | null;
};

export function statementLineMovement(line: { debitAmount: Prisma.Decimal; creditAmount: Prisma.Decimal }): { direction: BookDirection; amount: Prisma.Decimal } {
  if (line.creditAmount.gt(0)) return { direction: "IN", amount: line.creditAmount };
  if (line.debitAmount.gt(0)) return { direction: "OUT", amount: line.debitAmount };
  throw new ApiError(400, "LINE_EMPTY");
}

export function bookMovement(net: Prisma.Decimal): { direction: BookDirection; amount: Prisma.Decimal } {
  return net.isNegative() ? { direction: "OUT", amount: net.negated() } : { direction: "IN", amount: net };
}

/** Throws unless the source is a posted, unreversed movement on this company's bank GL account; returns its signed bank movement. */
export function verifyBookSource(source: ResolvedBookSource | null, companyId: bigint): Prisma.Decimal {
  if (!source || source.companyId !== companyId) throw new ApiError(404, "BOOK_SOURCE_NOT_FOUND");
  if (!source.approved || !source.journal || !source.journal.isLocked || source.journal.isReversal) throw new ApiError(409, "BOOK_SOURCE_NOT_POSTED");
  if (source.journal.reversed) throw new ApiError(409, "BOOK_SOURCE_REVERSED");
  if (!source.bankMovement || source.bankMovement.isZero()) throw new ApiError(400, "BOOK_SOURCE_WRONG_ACCOUNT");
  return source.bankMovement;
}

export function verifyBookMatch(
  line: { debitAmount: Prisma.Decimal; creditAmount: Prisma.Decimal },
  source: ResolvedBookSource | null,
  context: { companyId: bigint; alreadyMatched: boolean },
): Prisma.Decimal {
  const net = verifyBookSource(source, context.companyId);
  if (context.alreadyMatched) throw new ApiError(409, "SOURCE_ALREADY_MATCHED");
  const statement = statementLineMovement(line), book = bookMovement(net);
  if (statement.direction !== book.direction) throw new ApiError(400, "BOOK_DIRECTION_MISMATCH");
  if (!statement.amount.equals(book.amount)) throw new ApiError(400, "BOOK_AMOUNT_MISMATCH");
  return net;
}

export function assertReconDraft(status: string) {
  if (status !== "DRAFT") throw new ApiError(409, "RECON_LOCKED");
}

/** Cleared book balance from verified signed bank movements; finalization requires it to equal the statement closing balance. */
export function verifiedClearedBalance(opening: Prisma.Decimal | string, closing: Prisma.Decimal | string, verifiedMovements: Prisma.Decimal[]) {
  const cleared = verifiedMovements.reduce((sum, movement) => sum.plus(movement), new Prisma.Decimal(opening));
  return { cleared, difference: reconciliationDifference(closing, cleared) };
}