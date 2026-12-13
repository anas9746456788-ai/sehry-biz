import assert from "node:assert/strict";
import test from "node:test";
import { calculateBalanceSheet, calculateBudgetActual, calculateCashFlow, calculateProfitAndLoss, calculateVatSummary, type ReportLedgerLine } from "../lib/financial-report-calculations";
import { parseReportFilters, parseReportScope, parseReportType } from "../lib/financial-reports";

function line(input: Partial<ReportLedgerLine> & Pick<ReportLedgerLine, "accountCode" | "accountType" | "debit" | "credit">): ReportLedgerLine {
  return {
    companyId: "1", companySlot: 1, companyNameEn: "North Trading", companyNameAr: "شركة الشمال",
    entryDate: "2026-03-10", voucherNo: "JV-2026-000001", accountNameEn: input.accountCode,
    accountNameAr: input.accountCode, shopId: "11", shopCode: "SHP-0001", shopNameEn: "Central",
    shopNameAr: "الوسط", ...input,
  };
}

test("shop P&L applies normal debit and credit balances and calculates net profit", () => {
  const result = calculateProfitAndLoss([
    line({ accountCode: "4010", accountType: "REVENUE", debit: "0.00", credit: "100.00" }),
    line({ accountCode: "5010", accountType: "COGS", debit: "30.00", credit: "0.00" }),
    line({ accountCode: "6020", accountType: "EXPENSE", debit: "20.00", credit: "0.00" }),
  ]);
  assert.deepEqual(result.totals, { revenue: "100.00", cogs: "30.00", grossProfit: "70.00", expenses: "20.00", netProfit: "50.00" });
  assert.equal(result.rows.length, 3);
});

test("balance sheet carries current earnings into equity and balances", () => {
  const result = calculateBalanceSheet([
    line({ accountCode: "1010", accountType: "ASSET", debit: "115.00", credit: "50.00" }),
    line({ accountCode: "1030", accountType: "ASSET", debit: "0.00", credit: "0.00" }),
    line({ accountCode: "2020", accountType: "LIABILITY", debit: "0.00", credit: "15.00" }),
    line({ accountCode: "4010", accountType: "REVENUE", debit: "0.00", credit: "100.00" }),
    line({ accountCode: "6020", accountType: "EXPENSE", debit: "50.00", credit: "0.00" }),
  ]);
  assert.equal(result.totals.assets, "65.00");
  assert.equal(result.totals.liabilities, "15.00");
  assert.equal(result.totals.equity, "50.00");
  assert.equal(result.totals.liabilitiesAndEquity, result.totals.assets);
});

test("cash flow includes opening balances and period debit/credit movements", () => {
  const result = calculateCashFlow([
    line({ entryDate: "2026-03-01", accountCode: "1010", accountType: "ASSET", debit: "100.00", credit: "0.00" }),
    line({ entryDate: "2026-03-12", accountCode: "1010", accountType: "ASSET", debit: "50.00", credit: "20.00" }),
  ], "2026-03-10", "2026-03-31");
  assert.deepEqual(result.totals, { opening: "100.00", inflows: "50.00", outflows: "20.00", netChange: "30.00", closing: "130.00" });
});

test("delivery commission P&L and channel receivables reconcile without treating unpaid sales as cash", () => {
  const lines = [
    line({ accountCode: "1060", accountType: "ASSET", debit: "78", credit: "30" }),
    line({ accountCode: "1010", accountType: "ASSET", debit: "28", credit: "0" }),
    line({ accountCode: "5030", accountType: "COGS", debit: "22", credit: "0" }),
    line({ accountCode: "6060", accountType: "EXPENSE", debit: "2", credit: "0" }),
    line({ accountCode: "4010", accountType: "REVENUE", debit: "0", credit: "86.96" }),
    line({ accountCode: "2020", accountType: "LIABILITY", debit: "0", credit: "13.04" }),
  ];
  const pnl = calculateProfitAndLoss(lines);
  assert.equal(pnl.totals.cogs, "22.00"); assert.equal(pnl.totals.netProfit, "62.96");
  const sheet = calculateBalanceSheet(lines);
  assert.equal(sheet.rows.find((r) => r.accountCode === "1060")?.balance, "48.00");
  assert.equal(sheet.totals.assets, sheet.totals.liabilitiesAndEquity);
  const flow = calculateCashFlow(lines, "2026-03-01", "2026-03-31");
  assert.equal(flow.totals.inflows, "28.00"); assert.equal(flow.rows.find((r) => r.key === "closingReceivables")?.value, "48.00");
});

test("VAT summary nets input VAT against output VAT using posted account sides", () => {
  const result = calculateVatSummary([
    line({ accountCode: "2020", accountType: "LIABILITY", debit: "1.00", credit: "15.00" }),
    line({ accountCode: "1030", accountType: "ASSET", debit: "7.00", credit: "2.00" }),
  ]);
  assert.deepEqual(result, { output: "14.00", input: "5.00", net: "9.00" });
});

test("budget actual compares posted cost-center amounts to monthly plans", () => {
  const result = calculateBudgetActual([{
    companyId: "1", companySlot: 1, companyNameEn: "North Trading", companyNameAr: "شركة الشمال",
    shopId: "11", shopCode: "SHP-0001", shopNameEn: "Central", shopNameAr: "الوسط", categoryId: "4",
    categoryEn: "Rent", categoryAr: "إيجار", accountCode: "6020", month: "2026-03", planned: "100.00",
  }], [{
    companyId: "1", shopId: "11", accountCode: "6020", month: "2026-03", debit: "72.50", credit: "0.00",
  }]);
  assert.equal(result.rows[0].variance, "27.50");
  assert.equal(result.rows[0].utilization, "72.50%");
  assert.deepEqual(result.totals, { planned: "100.00", actual: "72.50", variance: "27.50" });
});

test("financial report filters validate scope, report type, dates and column allowlists", () => {
  assert.equal(parseReportScope("slot2"), "slot2");
  assert.throws(() => parseReportScope("slot3"), /INVALID_SCOPE/);
  assert.equal(parseReportType("vat-summary"), "vat-summary");
  assert.throws(() => parseReportType("raw-sql"), /INVALID_REPORT/);
  assert.throws(() => parseReportFilters(new URLSearchParams({ type: "builder", columns: "passwordHash" })), /INVALID_COLUMNS/);
  assert.throws(() => parseReportFilters(new URLSearchParams({ type: "shop-pnl", from: "2026-02-31" })), /INVALID_DATE/);
  assert.throws(() => parseReportFilters(new URLSearchParams({ type: "shop-pnl", from: "2026-04-02", to: "2026-04-01" })), /INVALID_DATE_RANGE/);
});
