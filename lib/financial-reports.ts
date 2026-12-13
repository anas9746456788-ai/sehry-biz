import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { calculateBalanceSheet, calculateBudgetActual, calculateCashFlow, calculateProfitAndLoss, calculateVatSummary, type ReportLedgerLine } from "@/lib/financial-report-calculations";
import { dashboardDates } from "@/lib/dashboard";
import { prisma } from "@/lib/prisma";

export type FinancialReportType = "shop-pnl" | "balance-sheet" | "cash-flow" | "executive-summary" | "budget-vs-actual" | "vat-summary" | "builder";
export type ReportScope = "all" | "slot1" | "slot2";
export type ReportDataset = "journal" | "sales" | "bills" | "expenses" | "budgets";
export type ReportColumn = { key: string; en: string; ar: string };
export type ReportFilters = {
  type: FinancialReportType;
  scope: ReportScope;
  from: string;
  to: string;
  shopId?: bigint;
  dataset: ReportDataset;
  columns: string[];
};

const builderColumns: Record<ReportDataset, ReportColumn[]> = {
  journal: [
    { key: "date", en: "Date", ar: "التاريخ" }, { key: "voucherNo", en: "Voucher", ar: "رقم القيد" },
    { key: "company", en: "Company", ar: "الشركة" }, { key: "shop", en: "Shop", ar: "الفرع" },
    { key: "accountCode", en: "Account code", ar: "رمز الحساب" }, { key: "account", en: "Account", ar: "الحساب" },
    { key: "debit", en: "Debit", ar: "مدين" }, { key: "credit", en: "Credit", ar: "دائن" },
  ],
  sales: [
    { key: "date", en: "Date", ar: "التاريخ" }, { key: "company", en: "Company", ar: "الشركة" },
    { key: "shop", en: "Shop", ar: "الفرع" }, { key: "gross", en: "Gross sales", ar: "إجمالي المبيعات" },
    { key: "outputVat", en: "Output VAT", ar: "ضريبة المخرجات" }, { key: "cash", en: "Cash", ar: "نقدًا" },
    { key: "card", en: "Card sales", ar: "مبيعات البطاقات" }, { key: "locked", en: "Status", ar: "الحالة" },
    { key: "channelGross", en: "Channel sales", ar: "مبيعات القنوات" },
    { key: "channelCommission", en: "Delivery commissions", ar: "عمولات التوصيل" },
    { key: "channelReceivable", en: "Channel receivable", ar: "مستحقات القنوات" },
  ],
  bills: [
    { key: "date", en: "Date", ar: "التاريخ" }, { key: "billNumber", en: "Bill number", ar: "رقم الفاتورة" },
    { key: "company", en: "Company", ar: "الشركة" }, { key: "shop", en: "Shop", ar: "الفرع" },
    { key: "supplier", en: "Supplier", ar: "المورد" }, { key: "net", en: "Net amount", ar: "المبلغ قبل الضريبة" },
    { key: "vat", en: "VAT", ar: "الضريبة" }, { key: "total", en: "Total", ar: "الإجمالي" },
    { key: "paymentStatus", en: "Payment status", ar: "حالة الدفع" },
  ],
  expenses: [
    { key: "date", en: "Date", ar: "التاريخ" }, { key: "code", en: "Expense", ar: "المصروف" },
    { key: "company", en: "Company", ar: "الشركة" }, { key: "shop", en: "Shop", ar: "الفرع" },
    { key: "category", en: "Category", ar: "الفئة" }, { key: "net", en: "Net amount", ar: "المبلغ قبل الضريبة" },
    { key: "vat", en: "VAT", ar: "الضريبة" }, { key: "total", en: "Total", ar: "الإجمالي" },
    { key: "locked", en: "Status", ar: "الحالة" },
  ],
  budgets: [
    { key: "month", en: "Month", ar: "الشهر" }, { key: "company", en: "Company", ar: "الشركة" },
    { key: "shop", en: "Shop", ar: "الفرع" }, { key: "category", en: "Category", ar: "الفئة" },
    { key: "planned", en: "Planned", ar: "المخطط" },
  ],
};

const reportColumns: Record<Exclude<FinancialReportType, "builder">, ReportColumn[]> = {
  "shop-pnl": [
    { key: "company", en: "Company", ar: "الشركة" }, { key: "shop", en: "Shop", ar: "الفرع" },
    { key: "accountCode", en: "Account code", ar: "رمز الحساب" }, { key: "account", en: "Account", ar: "الحساب" },
    { key: "type", en: "Category", ar: "التصنيف" }, { key: "debit", en: "Debit", ar: "مدين" },
    { key: "credit", en: "Credit", ar: "دائن" }, { key: "net", en: "Net amount", ar: "صافي المبلغ" },
  ],
  "balance-sheet": [
    { key: "company", en: "Company", ar: "الشركة" }, { key: "accountCode", en: "Account code", ar: "رمز الحساب" },
    { key: "account", en: "Account", ar: "الحساب" }, { key: "type", en: "Category", ar: "التصنيف" },
    { key: "balance", en: "Balance", ar: "الرصيد" },
  ],
  "cash-flow": [
    { key: "line", en: "Cash movement", ar: "حركة النقد" }, { key: "value", en: "Amount", ar: "المبلغ" },
  ],
  "executive-summary": [
    { key: "metric", en: "Financial measure", ar: "المؤشر المالي" }, { key: "value", en: "Amount", ar: "المبلغ" },
  ],
  "budget-vs-actual": [
    { key: "month", en: "Month", ar: "الشهر" }, { key: "company", en: "Company", ar: "الشركة" },
    { key: "shop", en: "Shop", ar: "الفرع" }, { key: "category", en: "Category", ar: "الفئة" },
    { key: "planned", en: "Planned", ar: "المخطط" }, { key: "actual", en: "Actual", ar: "الفعلي" },
    { key: "variance", en: "Variance", ar: "الفرق" }, { key: "utilization", en: "Utilization", ar: "نسبة الاستخدام" },
  ],
  "vat-summary": [
    { key: "company", en: "Company", ar: "الشركة" }, { key: "output", en: "Output VAT", ar: "ضريبة المخرجات" },
    { key: "input", en: "Input VAT", ar: "ضريبة المدخلات" }, { key: "net", en: "Net VAT position", ar: "صافي الضريبة" },
  ],
};

export function parseReportScope(value: string | null): ReportScope {
  if (value === null || value === "all") return "all";
  if (value === "slot1" || value === "slot2") return value;
  throw new ApiError(400, "INVALID_SCOPE");
}

export function parseReportType(value: string | null): FinancialReportType {
  if (value === "shop-pnl" || value === "balance-sheet" || value === "cash-flow" ||
    value === "executive-summary" || value === "budget-vs-actual" || value === "vat-summary" || value === "builder") return value;
  throw new ApiError(400, "INVALID_REPORT");
}

function parseDataset(value: string | null): ReportDataset {
  if (value === null || value === "journal" || value === "sales" || value === "bills" || value === "expenses" || value === "budgets") return value ?? "journal";
  throw new ApiError(400, "INVALID_DATASET");
}

function parseDate(value: string | null): Date | null {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiError(400, "INVALID_DATE");
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new ApiError(400, "INVALID_DATE");
  return date;
}

export function parseReportFilters(params: URLSearchParams, now = new Date()): ReportFilters {
  const type = parseReportType(params.get("type"));
  const scope = parseReportScope(params.get("scope"));
  const today = dashboardDates(now);
  const from = parseDate(params.get("from")) ?? today.monthStart;
  const to = parseDate(params.get("to")) ?? today.today;
  if (from > to) throw new ApiError(400, "INVALID_DATE_RANGE");
  const rawShop = params.get("shopId");
  let shopId: bigint | undefined;
  if (rawShop !== null) {
    if (!/^[1-9]\d{0,18}$/.test(rawShop) || BigInt(rawShop) > BigInt("9223372036854775807")) throw new ApiError(400, "INVALID_SHOP");
    shopId = BigInt(rawShop);
  }
  const dataset = parseDataset(params.get("dataset"));
  const allowed = builderColumns[dataset].map((column) => column.key);
  const requested = params.get("columns")?.split(",").filter(Boolean);
  const columns = requested ?? allowed;
  if (columns.length === 0 || columns.length > allowed.length || new Set(columns).size !== columns.length || columns.some((key) => !allowed.includes(key))) {
    throw new ApiError(400, "INVALID_COLUMNS");
  }
  return {
    type, scope, from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10),
    shopId, dataset, columns,
  };
}

function dateBounds(from: string, to: string) {
  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { gte: start, lt: end };
}

function monthBounds(from: string, to: string) {
  const start = new Date(`${from.slice(0, 7)}-01T00:00:00.000Z`);
  const end = new Date(`${to.slice(0, 7)}-01T00:00:00.000Z`);
  end.setUTCMonth(end.getUTCMonth() + 1);
  return { gte: start, lt: end };
}

function endExclusive(to: string) {
  const end = new Date(`${to}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return end;
}

function text(value: string | null | undefined) {
  return value ?? "";
}

function decimal(value: Prisma.Decimal | null | undefined) {
  return (value ?? new Prisma.Decimal(0)).toFixed(2);
}

function companyFields(company: { id: bigint; companySlot: number; nameEn: string; nameAr: string }) {
  return { companyId: company.id.toString(), companySlot: company.companySlot, companyNameEn: company.nameEn, companyNameAr: company.nameAr };
}

async function groupedLedger(
  tx: Prisma.TransactionClient,
  companies: { id: bigint; companySlot: number; nameEn: string; nameAr: string }[],
  bounds: { gte?: Date; lt?: Date },
  shopId?: bigint,
): Promise<ReportLedgerLine[]> {
  const accounts = await tx.chartOfAccount.findMany({ select: { id: true, accountCode: true, nameEn: true, nameAr: true, accountType: true } });
  const shops = await tx.shop.findMany({ where: { companyId: { in: companies.map((company) => company.id) } }, select: { id: true, shopCode: true, nameEn: true, nameAr: true } });
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const shopById = new Map(shops.map((shop) => [shop.id, shop]));
  const groups = await Promise.all(companies.map(async (company) => {
    const rows = await tx.journalEntryLine.groupBy({
      by: ["accountId", "shopId"],
      where: {
        ...(shopId ? { shopId } : {}),
        journalEntry: { companyId: company.id, isLocked: true, entryDate: bounds },
      },
      _sum: { debit: true, credit: true },
    });
    return rows.map((row) => {
      const account = accountById.get(row.accountId);
      if (!account) throw new ApiError(409, "INVALID_ACCOUNT_CONFIGURATION");
      const shop = row.shopId ? shopById.get(row.shopId) : undefined;
      return {
        ...companyFields(company), entryDate: "", voucherNo: "", accountCode: account.accountCode,
        accountNameEn: account.nameEn, accountNameAr: account.nameAr, accountType: account.accountType,
        shopId: row.shopId?.toString() ?? null, shopCode: shop?.shopCode ?? null,
        shopNameEn: shop?.nameEn ?? null, shopNameAr: shop?.nameAr ?? null,
        debit: decimal(row._sum.debit), credit: decimal(row._sum.credit),
      };
    });
  }));
  return groups.flat();
}

function reportRows(type: FinancialReportType, lines: ReportLedgerLine[], filters: ReportFilters, companies: { id: bigint; companySlot: number; nameEn: string; nameAr: string }[]) {
  if (type === "shop-pnl") {
    const result = calculateProfitAndLoss(lines);
    return { rows: result.rows.map((row) => ({
      company: row.companyNameEn, companyAr: row.companyNameAr,
      shop: row.shopCode ? `${row.shopCode} — ${row.shopNameEn}` : row.shopNameEn,
      shopAr: row.shopCode ? `${row.shopCode} — ${row.shopNameAr}` : row.shopNameAr,
      accountCode: row.accountCode, account: row.accountNameEn, accountAr: row.accountNameAr,
      type: row.accountType, typeAr: row.accountType, debit: row.debit, credit: row.credit, net: row.net,
    })), summary: Object.entries(result.totals).map(([key, value]) => ({ key, value })) };
  }
  if (type === "balance-sheet") {
    const result = calculateBalanceSheet(lines);
    return { rows: result.rows.map((row) => ({
      company: row.companyNameEn || (filters.scope === "all" ? "Consolidated" : companies[0]?.nameEn ?? ""),
      companyAr: row.companyNameAr || (filters.scope === "all" ? "موحد" : companies[0]?.nameAr ?? ""),
      accountCode: row.accountCode === "CURRENT_EARNINGS" ? "" : row.accountCode,
      account: row.accountNameEn, accountAr: row.accountNameAr, type: row.accountType, typeAr: row.accountType, balance: row.balance,
    })), summary: Object.entries(result.totals).map(([key, value]) => ({ key, value })) };
  }
  if (type === "cash-flow") {
    const from = filters.from;
    const result = calculateCashFlow(lines, from, filters.to);
    const labels = [
      { key: "opening", en: "Opening cash and settlement balances", ar: "الأرصدة النقدية وأرصدة التسوية الافتتاحية" },
      { key: "inflows", en: "Cash and settlement receipts", ar: "المقبوضات النقدية ومتحصلات التسوية" },
      { key: "outflows", en: "Cash and settlement payments", ar: "المدفوعات النقدية والتسويات" },
      { key: "netChange", en: "Net movement", ar: "صافي الحركة" },
      { key: "closing", en: "Closing cash and settlement balances", ar: "الأرصدة النقدية وأرصدة التسوية الختامية" },
      { key: "cashDepositedToBank", en: "Cash deposited to bank (internal transfer)", ar: "النقد المودع في البنك (تحويل داخلي)" },
      { key: "closingCashInHand", en: "Closing cash in hand", ar: "النقد في الصندوق الختامي" },
      { key: "closingBank", en: "Closing bank balance", ar: "رصيد البنك الختامي" },
      { key: "openingReceivables", en: "Opening channel receivables (non-cash)", ar: "مستحقات القنوات الافتتاحية (غير نقدية)" },
      { key: "receivableChange", en: "Change in channel receivables (non-cash)", ar: "التغير في مستحقات القنوات (غير نقدي)" },
      { key: "closingReceivables", en: "Closing channel receivables (non-cash)", ar: "مستحقات القنوات الختامية (غير نقدية)" },
    ];
    return { rows: result.rows.map((row) => ({ line: row.key, labelEn: labels.find((label) => label.key === row.key)?.en ?? row.key,
      labelAr: labels.find((label) => label.key === row.key)?.ar ?? row.key, value: row.value })), summary: Object.entries(result.totals).map(([key, value]) => ({ key, value })) };
  }
  if (type === "vat-summary") {
    const rows = companies.map((company) => {
      const vat = calculateVatSummary(lines.filter((line) => line.companyId === company.id.toString()));
      return { company: company.nameEn, companyAr: company.nameAr, ...vat };
    });
    const total = calculateVatSummary(lines);
    return { rows, summary: Object.entries(total).map(([key, value]) => ({ key, value })) };
  }
  if (type === "executive-summary") {
    const pnl = calculateProfitAndLoss(lines);
    const vat = calculateVatSummary(lines);
    const items = [
      ["revenue", "Revenue", "الإيرادات", pnl.totals.revenue],
      ["cogs", "Cost of goods and payment commissions", "تكلفة البضاعة وعمولات الدفع", pnl.totals.cogs],
      ["grossProfit", "Gross profit", "إجمالي الربح", pnl.totals.grossProfit],
      ["expenses", "Operating expenses", "المصروفات التشغيلية", pnl.totals.expenses],
      ["netProfit", "Net profit", "صافي الربح", pnl.totals.netProfit],
      ["outputVat", "Output VAT", "ضريبة المخرجات", vat.output],
      ["inputVat", "Input VAT", "ضريبة المدخلات", vat.input],
      ["netVat", "Net VAT position", "صافي الضريبة", vat.net],
    ] as const;
    return { rows: items.map(([key, labelEn, labelAr, value]) => ({ metric: key, labelEn, labelAr, value })), summary: items.map(([key, , , value]) => ({ key, value })) };
  }
  return { rows: [], summary: [] };
}

function sourceRow(companyName: string, companyNameAr: string, shopCode: string | null, shopName: string | null, shopNameAr: string | null) {
  return {
    company: companyName, companyAr: companyNameAr,
    shop: shopCode ? `${shopCode} — ${text(shopName)}` : text(shopName) || "Head Office",
    shopAr: shopCode ? `${shopCode} — ${text(shopNameAr)}` : text(shopNameAr) || "المكتب الرئيسي",
  };
}

async function getBuilderRows(tx: Prisma.TransactionClient, filters: ReportFilters, companyIds: bigint[], selectedShop: bigint | undefined) {
  const date = dateBounds(filters.from, filters.to);
  const companyFilter = { in: companyIds };
  const shopFilter = selectedShop ? { shopId: selectedShop } : {};
  const take = 1001;
  const shops = await tx.shop.findMany({
    where: { companyId: companyFilter }, select: { id: true, shopCode: true, nameEn: true, nameAr: true },
  });
  const shopById = new Map(shops.map((shop) => [shop.id, shop]));
  if (filters.dataset === "journal") {
    const found = await tx.journalEntryLine.findMany({
      where: { ...shopFilter, journalEntry: { companyId: companyFilter, isLocked: true, entryDate: date } },
      select: { debit: true, credit: true, account: { select: { accountCode: true, nameEn: true, nameAr: true } },
        shopId: true, journalEntry: { select: { entryDate: true, voucherNo: true, company: { select: { nameEn: true, nameAr: true } } } } },
      orderBy: [{ journalEntry: { entryDate: "asc" } }, { id: "asc" }], take,
    });
    return { columns: builderColumns.journal, rows: found.slice(0, 1000).map((row) => ({
      date: row.journalEntry.entryDate.toISOString().slice(0, 10), voucherNo: row.journalEntry.voucherNo,
      ...sourceRow(row.journalEntry.company.nameEn, row.journalEntry.company.nameAr, row.shopId ? shopById.get(row.shopId)?.shopCode ?? null : null,
        row.shopId ? shopById.get(row.shopId)?.nameEn ?? null : null, row.shopId ? shopById.get(row.shopId)?.nameAr ?? null : null),
      accountCode: row.account.accountCode, account: row.account.nameEn, accountAr: row.account.nameAr,
      debit: row.debit.toFixed(2), credit: row.credit.toFixed(2),
    })), truncated: found.length > 1000 };
  }
  if (filters.dataset === "sales") {
    const found = await tx.dailyPosSale.findMany({
      where: { companyId: companyFilter, ...(selectedShop ? { shopId: selectedShop } : {}), saleDate: date },
      select: { saleDate: true, totalGross: true, outputVat: true, cashAmt: true, madaGross: true, visaGross: true, mcGross: true, amexGross: true, otherCardGross: true, isLocked: true,
        channelGross: true, channelCommission: true, channelBreakdowns: { select: { netReceivable: true, settledAmount: true } },
        company: { select: { nameEn: true, nameAr: true } }, shop: { select: { shopCode: true, nameEn: true, nameAr: true } } },
      orderBy: [{ saleDate: "asc" }, { id: "asc" }], take,
    });
    return { columns: builderColumns.sales, rows: found.slice(0, 1000).map((row) => ({
      date: row.saleDate.toISOString().slice(0, 10), ...sourceRow(row.company.nameEn, row.company.nameAr, row.shop.shopCode, row.shop.nameEn, row.shop.nameAr),
      gross: row.totalGross.toFixed(2), outputVat: row.outputVat.toFixed(2), cash: row.cashAmt.toFixed(2),
      card: row.madaGross.plus(row.visaGross).plus(row.mcGross).plus(row.amexGross).plus(row.otherCardGross).toFixed(2),
      channelGross: row.channelGross.toFixed(2), channelCommission: row.channelCommission.toFixed(2),
      channelReceivable: row.channelBreakdowns.reduce((sum, b) => sum.plus(b.netReceivable).minus(b.settledAmount), new Prisma.Decimal(0)).toFixed(2),
      locked: row.isLocked ? "Locked" : "Open",
    })), truncated: found.length > 1000 };
  }
  if (filters.dataset === "bills") {
    const found = await tx.purchaseBill.findMany({
      where: { companyId: companyFilter, ...(selectedShop ? { shopId: selectedShop } : {}), billDate: date },
      select: { billDate: true, billNumber: true, amountExclTax: true, taxAmount: true, totalAmount: true, paymentStatus: true,
        company: { select: { nameEn: true, nameAr: true } }, shop: { select: { shopCode: true, nameEn: true, nameAr: true } },
        supplier: { select: { nameEn: true, nameAr: true } } },
      orderBy: [{ billDate: "asc" }, { id: "asc" }], take,
    });
    return { columns: builderColumns.bills, rows: found.slice(0, 1000).map((row) => ({
      date: row.billDate.toISOString().slice(0, 10), billNumber: row.billNumber,
      ...sourceRow(row.company.nameEn, row.company.nameAr, row.shop.shopCode, row.shop.nameEn, row.shop.nameAr),
      supplier: row.supplier.nameEn, supplierAr: row.supplier.nameAr ?? row.supplier.nameEn,
      net: row.amountExclTax.toFixed(2), vat: row.taxAmount.toFixed(2),
      total: row.totalAmount.toFixed(2), paymentStatus: row.paymentStatus,
    })), truncated: found.length > 1000 };
  }
  if (filters.dataset === "expenses") {
    const found = await tx.companyExpense.findMany({
      where: { companyId: companyFilter, ...(selectedShop ? { shopId: selectedShop } : {}), expenseDate: date },
      select: { expenseDate: true, expenseCode: true, amountExclVat: true, vatAmount: true, totalAmount: true, isLocked: true,
        company: { select: { nameEn: true, nameAr: true } }, shop: { select: { shopCode: true, nameEn: true, nameAr: true } },
        category: { select: { nameEn: true, nameAr: true } } },
      orderBy: [{ expenseDate: "asc" }, { id: "asc" }], take,
    });
    return { columns: builderColumns.expenses, rows: found.slice(0, 1000).map((row) => ({
      date: row.expenseDate.toISOString().slice(0, 10), code: row.expenseCode,
      ...sourceRow(row.company.nameEn, row.company.nameAr, row.shop?.shopCode ?? null, row.shop?.nameEn ?? null, row.shop?.nameAr ?? null),
      category: row.category.nameEn, categoryAr: row.category.nameAr,
      net: row.amountExclVat.toFixed(2), vat: row.vatAmount.toFixed(2),
      total: row.totalAmount.toFixed(2), locked: row.isLocked ? "Locked" : "Open",
    })), truncated: found.length > 1000 };
  }
  const bounds = monthBounds(filters.from, filters.to);
  const found = await tx.shopBudget.findMany({
    where: { companyId: companyFilter, ...(selectedShop ? { shopId: selectedShop } : {}), budgetMonth: bounds },
    select: { budgetMonth: true, plannedAmount: true, shop: { select: { shopCode: true, nameEn: true, nameAr: true, company: { select: { nameEn: true, nameAr: true } } } },
      expenseCategory: { select: { nameEn: true, nameAr: true } } },
    orderBy: [{ budgetMonth: "asc" }, { shop: { shopCode: "asc" } }, { id: "asc" }], take,
  });
  return { columns: builderColumns.budgets, rows: found.slice(0, 1000).map((row) => ({
    month: row.budgetMonth.toISOString().slice(0, 7), company: row.shop.company.nameEn, companyAr: row.shop.company.nameAr,
    shop: `${row.shop.shopCode} — ${row.shop.nameEn}`, shopAr: `${row.shop.shopCode} — ${row.shop.nameAr}`,
    category: row.expenseCategory.nameEn, categoryAr: row.expenseCategory.nameAr, planned: row.plannedAmount.toFixed(2),
  })), truncated: found.length > 1000 };
}

async function getBudgetVsActual(
  tx: Prisma.TransactionClient,
  companies: { id: bigint; companySlot: number; nameEn: string; nameAr: string }[],
  filters: ReportFilters,
  selectedShop?: bigint,
) {
  const bounds = monthBounds(filters.from, filters.to);
  const budgets = await tx.shopBudget.findMany({
    where: { companyId: { in: companies.map((company) => company.id) }, ...(selectedShop ? { shopId: selectedShop } : {}), budgetMonth: bounds },
    select: { companyId: true, shopId: true, expenseCategoryId: true, budgetMonth: true, plannedAmount: true,
      shop: { select: { shopCode: true, nameEn: true, nameAr: true } },
      expenseCategory: { select: { nameEn: true, nameAr: true, coaAccountId: true, coaAccount: { select: { accountCode: true } } } } },
    orderBy: [{ budgetMonth: "asc" }, { shop: { shopCode: "asc" } }, { expenseCategory: { nameEn: "asc" } }],
  });
  const companyById = new Map(companies.map((company) => [company.id, company]));
  const accountIds = [...new Set(budgets.map((budget) => budget.expenseCategory.coaAccountId))];
  const actuals: { companyId: string; shopId: string | null; accountCode: string; month: string; debit: string; credit: string }[] = [];
  if (accountIds.length) {
    const startDate = bounds.gte.toISOString().slice(0, 10);
    const endDate = bounds.lt.toISOString().slice(0, 10);
    for (const company of companies) {
      const rows = await tx.$queryRaw<{ shopId: bigint | null; accountId: bigint; month: string; debit: string; credit: string }[]>`
        SELECT l.shop_id AS "shopId", l.account_id AS "accountId",
          TO_CHAR(DATE_TRUNC('month', e.entry_date), 'YYYY-MM') AS month,
          COALESCE(SUM(l.debit), 0)::text AS debit, COALESCE(SUM(l.credit), 0)::text AS credit
        FROM journal_entry_lines l
        INNER JOIN journal_entries e ON e.id = l.journal_entry_id
        WHERE e.company_id = ${company.id} AND e.is_locked = true
          AND e.entry_date >= ${startDate}::date AND e.entry_date < ${endDate}::date
          AND l.account_id IN (${Prisma.join(accountIds)})
        GROUP BY l.shop_id, l.account_id, DATE_TRUNC('month', e.entry_date)`;
      const accountCodes = new Map(budgets.map((budget) => [budget.expenseCategory.coaAccountId, budget.expenseCategory.coaAccount.accountCode]));
      actuals.push(...rows.map((row) => ({
        companyId: company.id.toString(), shopId: row.shopId?.toString() ?? null,
        accountCode: accountCodes.get(row.accountId) ?? "", month: row.month,
        debit: row.debit, credit: row.credit,
      })));
    }
  }
  const normalized = budgets.map((budget) => {
    const company = companyById.get(budget.companyId);
    if (!company) throw new ApiError(409, "INVALID_COMPANY_CONFIGURATION");
    return {
      companyId: budget.companyId.toString(), companySlot: company.companySlot,
      companyNameEn: company.nameEn, companyNameAr: company.nameAr, shopId: budget.shopId.toString(),
      shopCode: budget.shop.shopCode, shopNameEn: budget.shop.nameEn, shopNameAr: budget.shop.nameAr,
      categoryId: budget.expenseCategoryId.toString(), categoryEn: budget.expenseCategory.nameEn,
      categoryAr: budget.expenseCategory.nameAr, accountCode: budget.expenseCategory.coaAccount.accountCode,
      month: budget.budgetMonth.toISOString().slice(0, 7), planned: budget.plannedAmount.toFixed(2),
    };
  });
  return calculateBudgetActual(normalized, actuals);
}

export async function getFinancialReport(filters: ReportFilters) {
  return prisma.$transaction(async (tx) => {
  const companies = await tx.company.findMany({
    where: filters.scope === "all" ? {} : { companySlot: filters.scope === "slot1" ? 1 : 2 },
    select: { id: true, companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true },
    orderBy: { companySlot: "asc" },
  });
  if (companies.length > 2 || companies.some((company) => company.companySlot !== 1 && company.companySlot !== 2)) {
    throw new ApiError(409, "INVALID_COMPANY_CONFIGURATION");
  }
  const shopWhere = { companyId: { in: companies.map((company) => company.id) }, ...(filters.shopId ? { id: filters.shopId } : {}) };
  const shops = await tx.shop.findMany({
    where: shopWhere, select: { id: true, shopCode: true, nameEn: true, nameAr: true, companyId: true },
    orderBy: { shopCode: "asc" },
  });
  if (filters.shopId && !shops.length) throw new ApiError(400, "INVALID_SHOP");
  const companyIds = companies.map((company) => company.id);
  const columns = filters.type === "builder" ? builderColumns[filters.dataset] : reportColumns[filters.type];
  const visibleColumns = columns.filter((column) => filters.type !== "builder" || filters.columns.includes(column.key));

  if (filters.type === "builder") {
    const result = await getBuilderRows(tx, filters, companyIds, filters.shopId);
    const selected = result.columns.filter((column) => filters.columns.includes(column.key));
    return {
      type: filters.type, scope: filters.scope, from: filters.from, to: filters.to,
      companies, shops, columns: selected, rows: result.rows, summary: [],
      truncated: result.truncated, dataset: filters.dataset,
    };
  }

  if (filters.type === "budget-vs-actual") {
    const result = await getBudgetVsActual(tx, companies, filters, filters.shopId);
    const rows = result.rows.map((row) => ({
      month: row.month, company: row.companyNameEn, companyAr: row.companyNameAr,
      shop: `${row.shopCode} — ${row.shopNameEn}`, shopAr: `${row.shopCode} — ${row.shopNameAr}`,
      category: row.categoryEn, categoryAr: row.categoryAr,
      planned: row.planned, actual: row.actual, variance: row.variance, utilization: row.utilization,
    }));
    return {
      type: filters.type, scope: filters.scope, from: filters.from, to: filters.to, companies, shops,
      columns: visibleColumns, rows,
      summary: Object.entries(result.totals).map(([key, value]) => ({ key, value })), truncated: false,
    };
  }

  const bounds = filters.type === "balance-sheet"
    ? { lt: endExclusive(filters.to) }
    : dateBounds(filters.from, filters.to);
  const lines = await groupedLedger(tx, companies, bounds, filters.shopId);
  if (filters.type === "cash-flow") {
    const open = await groupedLedger(tx, companies, { lt: new Date(`${filters.from}T00:00:00.000Z`) }, filters.shopId);
    const priorDate = new Date(`${filters.from}T00:00:00.000Z`);
    priorDate.setUTCDate(priorDate.getUTCDate() - 1);
    const openingRows = open.map((line) => ({ ...line, entryDate: priorDate.toISOString().slice(0, 10) }));
    const periodRows = lines.map((line) => ({ ...line, entryDate: filters.from }));
    const combined = [...openingRows, ...periodRows];
    const result = reportRows(filters.type, combined, filters, companies);
    return { type: filters.type, scope: filters.scope, from: filters.from, to: filters.to, companies, shops,
      columns: visibleColumns, ...result, truncated: false };
  }
  const result = reportRows(filters.type, lines, filters, companies);
  return {
    type: filters.type, scope: filters.scope, from: filters.from, to: filters.to, companies, shops,
    columns: visibleColumns, rows: result.rows, summary: result.summary, truncated: false,
  };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
