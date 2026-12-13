import { Prisma } from "@prisma/client";

export type ReportLedgerLine = {
  companyId: string;
  companySlot: number;
  companyNameEn: string;
  companyNameAr: string;
  entryDate: string;
  voucherNo: string;
  accountCode: string;
  accountNameEn: string;
  accountNameAr: string;
  accountType: string;
  shopId: string | null;
  shopCode: string | null;
  shopNameEn: string | null;
  shopNameAr: string | null;
  debit: string;
  credit: string;
};

const zero = () => new Prisma.Decimal(0);
const amount = (value: string) => new Prisma.Decimal(value);
const money = (value: Prisma.Decimal) => value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);

function normalBalance(line: ReportLedgerLine): Prisma.Decimal {
  return amount(line.debit).minus(line.credit);
}

function total(lines: ReportLedgerLine[], predicate: (line: ReportLedgerLine) => boolean, side: "debit" | "credit") {
  return lines.filter(predicate).reduce((sum, line) => sum.plus(line[side]), zero());
}

export function calculateProfitAndLoss(lines: ReportLedgerLine[]) {
  const grouped = new Map<string, {
    companyId: string; companySlot: number; companyNameEn: string; companyNameAr: string;
    shopId: string | null; shopCode: string; shopNameEn: string; shopNameAr: string;
    accountCode: string; accountNameEn: string; accountNameAr: string; accountType: string;
    debit: Prisma.Decimal; credit: Prisma.Decimal;
  }>();
  for (const line of lines) {
    if (!["REVENUE", "COGS", "EXPENSE"].includes(line.accountType)) continue;
    const key = [line.companyId, line.shopId ?? "hq", line.accountCode].join(":");
    const existing = grouped.get(key) ?? {
      companyId: line.companyId, companySlot: line.companySlot, companyNameEn: line.companyNameEn,
      companyNameAr: line.companyNameAr, shopId: line.shopId, shopCode: line.shopCode ?? "",
      shopNameEn: line.shopNameEn ?? "Head Office", shopNameAr: line.shopNameAr ?? "المكتب الرئيسي",
      accountCode: line.accountCode, accountNameEn: line.accountNameEn, accountNameAr: line.accountNameAr,
      accountType: line.accountType, debit: zero(), credit: zero(),
    };
    existing.debit = existing.debit.plus(line.debit);
    existing.credit = existing.credit.plus(line.credit);
    grouped.set(key, existing);
  }
  const rows = [...grouped.values()].map((item) => ({
    ...item, debit: money(item.debit), credit: money(item.credit),
    net: money(item.accountType === "REVENUE" ? item.credit.minus(item.debit) : item.debit.minus(item.credit)),
  })).sort((a, b) => a.companySlot - b.companySlot || a.shopCode.localeCompare(b.shopCode) || a.accountCode.localeCompare(b.accountCode));
  const revenue = rows.filter((row) => row.accountType === "REVENUE").reduce((sum, row) => sum.plus(row.net), zero());
  const cogs = rows.filter((row) => row.accountType === "COGS").reduce((sum, row) => sum.plus(row.net), zero());
  const expenses = rows.filter((row) => row.accountType === "EXPENSE").reduce((sum, row) => sum.plus(row.net), zero());
  return { rows, totals: { revenue: money(revenue), cogs: money(cogs), grossProfit: money(revenue.minus(cogs)), expenses: money(expenses), netProfit: money(revenue.minus(cogs).minus(expenses)) } };
}

export function calculateBalanceSheet(lines: ReportLedgerLine[]) {
  const grouped = new Map<string, {
    companyId: string; companySlot: number; companyNameEn: string; companyNameAr: string;
    accountCode: string; accountNameEn: string; accountNameAr: string; accountType: string;
    debit: Prisma.Decimal; credit: Prisma.Decimal;
  }>();
  for (const line of lines) {
    if (!["ASSET", "LIABILITY", "EQUITY"].includes(line.accountType)) continue;
    const key = [line.companyId, line.accountCode].join(":");
    const existing = grouped.get(key) ?? {
      companyId: line.companyId, companySlot: line.companySlot, companyNameEn: line.companyNameEn,
      companyNameAr: line.companyNameAr, accountCode: line.accountCode, accountNameEn: line.accountNameEn,
      accountNameAr: line.accountNameAr, accountType: line.accountType, debit: zero(), credit: zero(),
    };
    existing.debit = existing.debit.plus(line.debit);
    existing.credit = existing.credit.plus(line.credit);
    grouped.set(key, existing);
  }
  const rows = [...grouped.values()].map((item) => ({
    companyId: item.companyId, companySlot: item.companySlot, companyNameEn: item.companyNameEn,
    companyNameAr: item.companyNameAr, accountCode: item.accountCode, accountNameEn: item.accountNameEn,
    accountNameAr: item.accountNameAr, accountType: item.accountType,
    balance: money(item.accountType === "ASSET" ? item.debit.minus(item.credit) : item.credit.minus(item.debit)),
  })).sort((a, b) => a.companySlot - b.companySlot || a.accountType.localeCompare(b.accountType) || a.accountCode.localeCompare(b.accountCode));
  const profit = calculateProfitAndLoss(lines).totals.netProfit;
  const assets = rows.filter((row) => row.accountType === "ASSET").reduce((sum, row) => sum.plus(row.balance), zero());
  const liabilities = rows.filter((row) => row.accountType === "LIABILITY").reduce((sum, row) => sum.plus(row.balance), zero());
  const equity = rows.filter((row) => row.accountType === "EQUITY").reduce((sum, row) => sum.plus(row.balance), zero()).plus(profit);
  rows.push({
    companyId: "", companySlot: 0, companyNameEn: "", companyNameAr: "", accountCode: "CURRENT_EARNINGS",
    accountNameEn: "Current earnings", accountNameAr: "أرباح الفترة الحالية", accountType: "EQUITY", balance: money(amount(profit)),
  });
  return { rows, totals: { assets: money(assets), liabilities: money(liabilities), equity: money(equity), liabilitiesAndEquity: money(liabilities.plus(equity)) } };
}

export function calculateCashFlow(lines: ReportLedgerLine[], from: string, to: string) {
  const cashCodes = new Set(["1010", "1020"]);
  const cashLines = lines.filter((line) => cashCodes.has(line.accountCode));
  const opening = cashLines.filter((line) => line.entryDate < from).reduce((sum, line) => sum.plus(normalBalance(line)), zero());
  const period = cashLines.filter((line) => line.entryDate >= from && line.entryDate <= to);
  // Cash in hand -> bank deposits move money between cash accounts; exclude them from receipts and payments.
  const vouchers = new Map<string, { bankIn: Prisma.Decimal; handOut: Prisma.Decimal }>();
  for (const line of period) {
    const key = `${line.companyId}:${line.voucherNo}`;
    const item = vouchers.get(key) ?? { bankIn: zero(), handOut: zero() };
    if (line.accountCode === "1020") item.bankIn = item.bankIn.plus(line.debit);
    if (line.accountCode === "1010") item.handOut = item.handOut.plus(line.credit);
    vouchers.set(key, item);
  }
  const bankDeposits = [...vouchers.values()].reduce((sum, item) => sum.plus(Prisma.Decimal.min(item.bankIn, item.handOut)), zero());
  const inflows = total(period, () => true, "debit").minus(bankDeposits);
  const outflows = total(period, () => true, "credit").minus(bankDeposits);
  const netChange = inflows.minus(outflows);
  const balanceOf = (code: string) => cashLines.filter((line) => line.accountCode === code && line.entryDate <= to).reduce((sum, line) => sum.plus(normalBalance(line)), zero());
  const receivableLines = lines.filter((line) => ["1050", "1060", "1070"].includes(line.accountCode));
  const openingReceivables = receivableLines.filter((line) => line.entryDate < from).reduce((sum, line) => sum.plus(normalBalance(line)), zero());
  const receivableChange = receivableLines.filter((line) => line.entryDate >= from && line.entryDate <= to)
    .reduce((sum, line) => sum.plus(normalBalance(line)), zero());
  return {
    rows: [
      { key: "opening", value: money(opening) },
      { key: "inflows", value: money(inflows) },
      { key: "outflows", value: money(outflows) },
      { key: "netChange", value: money(netChange) },
      { key: "closing", value: money(opening.plus(netChange)) },
      ...(bankDeposits.gt(0) ? [{ key: "cashDepositedToBank", value: money(bankDeposits) }] : []),
      { key: "closingCashInHand", value: money(balanceOf("1010")) },
      { key: "closingBank", value: money(balanceOf("1020")) },
      ...(receivableLines.length ? [
        { key: "openingReceivables", value: money(openingReceivables) },
        { key: "receivableChange", value: money(receivableChange) },
        { key: "closingReceivables", value: money(openingReceivables.plus(receivableChange)) },
      ] : []),
    ],
    totals: { opening: money(opening), inflows: money(inflows), outflows: money(outflows), netChange: money(netChange), closing: money(opening.plus(netChange)) },
  };
}

export function calculateVatSummary(lines: ReportLedgerLine[]) {
  const output = total(lines, (line) => line.accountCode === "2020", "credit")
    .minus(total(lines, (line) => line.accountCode === "2020", "debit"));
  const input = total(lines, (line) => line.accountCode === "1030", "debit")
    .minus(total(lines, (line) => line.accountCode === "1030", "credit"));
  return { output: money(output), input: money(input), net: money(output.minus(input)) };
}

export function calculateBudgetActual(
  budgets: { companyId: string; companySlot: number; companyNameEn: string; companyNameAr: string; shopId: string; shopCode: string; shopNameEn: string; shopNameAr: string; categoryId: string; categoryEn: string; categoryAr: string; accountCode: string; month: string; planned: string }[],
  actuals: { companyId: string; shopId: string | null; accountCode: string; month: string; debit: string; credit: string }[],
) {
  const actualByKey = new Map<string, Prisma.Decimal>();
  for (const item of actuals) {
    if (!item.shopId) continue;
    const key = [item.companyId, item.shopId, item.accountCode, item.month].join(":");
    actualByKey.set(key, (actualByKey.get(key) ?? zero()).plus(amount(item.debit).minus(item.credit)));
  }
  const rows = budgets.map((item) => {
    const actual = actualByKey.get([item.companyId, item.shopId, item.accountCode, item.month].join(":")) ?? zero();
    const planned = amount(item.planned);
    return { ...item, actual: money(actual), variance: money(planned.minus(actual)), utilization: planned.isZero() ? "—" : `${money(actual.dividedBy(planned).times(100))}%` };
  });
  const totals = rows.reduce((sum, row) => ({
    planned: sum.planned.plus(row.planned), actual: sum.actual.plus(row.actual),
  }), { planned: zero(), actual: zero() });
  return { rows, totals: { planned: money(totals.planned), actual: money(totals.actual), variance: money(totals.planned.minus(totals.actual)) } };
}
