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
