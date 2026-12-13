"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useLanguage } from "@/components/app-shell";
import { useCompanyLabels } from "@/components/company-labels";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout, PrintSummary } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import type { ReportColumn } from "@/lib/financial-reports";

type ReportType = "shop-pnl" | "balance-sheet" | "cash-flow" | "executive-summary" | "budget-vs-actual" | "vat-summary" | "builder";
type Dataset = "journal" | "sales" | "bills" | "expenses" | "budgets";
type Scope = "all" | "slot1" | "slot2";
type ReportRow = Record<string, string>;
type Company = { id: string; companySlot: number; nameEn: string; nameAr: string; vatTrn: string; crNumber: string; logoUrl: string | null };
type Shop = { id: string; shopCode: string; nameEn: string; nameAr: string; companyId: string };
type ReportData = {
  type: ReportType; scope: Scope; from: string; to: string; companies: Company[]; shops: Shop[];
  columns: ReportColumn[]; rows: ReportRow[]; summary: { key: string; value: string }[];
  truncated: boolean; dataset?: Dataset;
};
type Filters = { type: ReportType; scope: Scope; from: string; to: string; shopId: string; dataset: Dataset; columns: string[] };

const cardClass = "rounded-2xl border border-border bg-surface shadow-sm";
const datasetColumns: Record<Dataset, string[]> = {
  journal: ["date", "voucherNo", "company", "shop", "accountCode", "account", "debit", "credit"],
  sales: ["date", "company", "shop", "gross", "outputVat", "cash", "card", "locked", "channelGross", "channelCommission", "channelReceivable"],
  bills: ["date", "billNumber", "company", "shop", "supplier", "net", "vat", "total", "paymentStatus"],
  expenses: ["date", "code", "company", "shop", "category", "net", "vat", "total", "locked"],
  budgets: ["month", "company", "shop", "category", "planned"],
};
const datasetColumnLabels: Record<Dataset, Record<string, [string, string]>> = {
  journal: {
    date: ["Date", "التاريخ"], voucherNo: ["Voucher", "رقم القيد"], company: ["Company", "الشركة"],
    shop: ["Shop", "الفرع"], accountCode: ["Account code", "رمز الحساب"], account: ["Account", "الحساب"],
    debit: ["Debit", "مدين"], credit: ["Credit", "دائن"],
  },
  sales: {
    date: ["Date", "التاريخ"], company: ["Company", "الشركة"], shop: ["Shop", "الفرع"],
    gross: ["Gross sales", "إجمالي المبيعات"], outputVat: ["Output VAT", "ضريبة المخرجات"],
    cash: ["Cash", "نقدًا"], card: ["Card sales", "مبيعات البطاقات"], locked: ["Status", "الحالة"],
    channelGross: ["Channel sales", "مبيعات القنوات"], channelCommission: ["Delivery commissions", "عمولات التوصيل"],
    channelReceivable: ["Channel receivable", "مستحقات القنوات"],
  },
  bills: {
    date: ["Date", "التاريخ"], billNumber: ["Bill number", "رقم الفاتورة"], company: ["Company", "الشركة"],
    shop: ["Shop", "الفرع"], supplier: ["Supplier", "المورد"], net: ["Net amount", "المبلغ قبل الضريبة"],
    vat: ["VAT", "الضريبة"], total: ["Total", "الإجمالي"], paymentStatus: ["Payment status", "حالة الدفع"],
  },
  expenses: {
    date: ["Date", "التاريخ"], code: ["Expense", "المصروف"], company: ["Company", "الشركة"],
    shop: ["Shop", "الفرع"], category: ["Category", "الفئة"], net: ["Net amount", "المبلغ قبل الضريبة"],
    vat: ["VAT", "الضريبة"], total: ["Total", "الإجمالي"], locked: ["Status", "الحالة"],
  },
  budgets: {
    month: ["Month", "الشهر"], company: ["Company", "الشركة"], shop: ["Shop", "الفرع"],
    category: ["Category", "الفئة"], planned: ["Planned", "المخطط"],
  },
};
const currencyKeys = new Set(["debit", "credit", "net", "balance", "value", "planned", "actual", "variance", "output", "input", "gross", "outputVat", "cash", "card", "vat", "total", "channelGross", "channelCommission", "channelReceivable"]);

function formatSar(value: string, ar: boolean) {
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(value)) return value;
  const negative = value.startsWith("-");
  const [whole, fraction = "00"] = (negative ? value.slice(1) : value).split(".");
  const locale = ar ? "ar-SA" : "en-US";
  const integer = new Intl.NumberFormat(locale).format(BigInt(whole));
  const decimals = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2, useGrouping: false }).format(Number(fraction.padEnd(2, "0")));
  return `${negative ? "-" : ""}${integer}${ar ? "٫" : "."}${decimals} ${ar ? "ر.س" : "SAR"}`;
}

function cellValue(row: ReportRow, key: string, ar: boolean) {
  const localized: Record<string, string> = {
    company: "companyAr", shop: "shopAr", account: "accountAr", category: "categoryAr",
    supplier: "supplierAr", type: "typeAr", line: ar ? "labelAr" : "labelEn", metric: ar ? "labelAr" : "labelEn",
  };
  if (key === "line" || key === "metric") return row[localized[key]] ?? row[key] ?? "";
  if (key === "type") {
    const typeLabels: Record<string, [string, string]> = {
      REVENUE: ["Revenue", "الإيرادات"], COGS: ["Cost of goods", "تكلفة البضاعة"],
      EXPENSE: ["Expense", "مصروف"], ASSET: ["Asset", "أصل"],
      LIABILITY: ["Liability", "التزام"], EQUITY: ["Equity", "حقوق الملكية"],
    };
    return typeLabels[row[key]]?.[ar ? 1 : 0] ?? row[key] ?? "";
  }
  if (ar && localized[key] && row[localized[key]]) return row[localized[key]];
  if (key === "paymentStatus") {
    const statuses: Record<string, [string, string]> = {
      PAID: ["Paid", "مدفوعة"], UNPAID: ["Unpaid", "غير مدفوعة"],
    };
    return statuses[row[key]]?.[ar ? 1 : 0] ?? row[key] ?? "";
  }
  if (key === "locked") return row[key] === "Locked" ? (ar ? "مقفل" : "Locked") : row[key] === "Open" ? (ar ? "مفتوح" : "Open") : row[key] ?? "";
  return row[key] ?? "";
}

function summaryLabel(key: string, ar: boolean) {
  const labels: Record<string, [string, string]> = {
    revenue: ["Revenue", "الإيرادات"], cogs: ["Cost of goods and card charges", "تكلفة البضاعة ورسوم البطاقات"],
    grossProfit: ["Gross profit", "إجمالي الربح"], expenses: ["Operating expenses", "المصروفات التشغيلية"],
    netProfit: ["Net profit", "صافي الربح"], assets: ["Total assets", "إجمالي الأصول"],
    liabilities: ["Total liabilities", "إجمالي الالتزامات"], equity: ["Total equity", "إجمالي حقوق الملكية"],
    liabilitiesAndEquity: ["Liabilities and equity", "الالتزامات وحقوق الملكية"],
    opening: ["Opening balance", "الرصيد الافتتاحي"], inflows: ["Receipts", "المقبوضات"],
    outflows: ["Payments", "المدفوعات"], netChange: ["Net movement", "صافي الحركة"],
    closing: ["Closing balance", "الرصيد الختامي"], output: ["Output VAT", "ضريبة المخرجات"],
    input: ["Input VAT", "ضريبة المدخلات"], net: ["Net VAT position", "صافي الضريبة"],
    outputVat: ["Output VAT", "ضريبة المخرجات"], inputVat: ["Input VAT", "ضريبة المدخلات"],
    netVat: ["Net VAT position", "صافي الضريبة"], planned: ["Planned", "المخطط"],
    actual: ["Actual", "الفعلي"], variance: ["Variance", "الفرق"],
  };
  const title = labels[key] ?? [key, key];
  return ar ? title[1] : title[0];
}

function reportTitle(type: ReportType, ar: boolean) {
  const titles: Record<ReportType, [string, string]> = {
    "shop-pnl": ["Shop-wise Profit & Loss", "قائمة الأرباح والخسائر حسب الفرع"],
    "balance-sheet": ["Balance Sheet", "الميزانية العمومية"],
    "cash-flow": ["Cash Flow", "التدفقات النقدية"],
    "executive-summary": ["Executive Financial Summary", "الملخص المالي التنفيذي"],
    "budget-vs-actual": ["Budget vs. Actual", "الموازنة مقابل الفعلي"],
    "vat-summary": ["VAT Return Summary", "ملخص الإقرار الضريبي"],
    builder: ["Universal Report Builder", "منشئ التقارير العام"],
  };
  return ar ? titles[type][1] : titles[type][0];
}

export function FinancialReportsPage() {
  const { language } = useLanguage();
  const { nameForSlot, lockedScope, scopeOptions } = useCompanyLabels();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [filters, setFilters] = useState<Filters>({
    type: "executive-summary", scope: "all", from: "", to: "", shopId: "", dataset: "journal",
    columns: datasetColumns.journal,
  });
  const [applied, setApplied] = useState(filters);
  const activeScope = lockedScope ?? filters.scope;
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      type: applied.type, scope: applied.scope, from: applied.from, to: applied.to,
      dataset: applied.dataset, columns: applied.columns.join(","),
    });
    if (applied.shopId) params.set("shopId", applied.shopId);
    fetch(`/api/reports?${params}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          const body = await response.json() as { error?: string };
          throw new Error(body.error ?? `HTTP_${response.status}`);
        }
        return response.json() as Promise<ReportData>;
      })
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setFilters((previous) => ({
          ...previous, from: previous.from || result.from, to: previous.to || result.to,
        }));
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          console.error("Could not load financial report:", cause);
          setData(null);
          setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [applied]);

  const filteredShops = useMemo(() => data?.shops.filter((shop) => {
    if (activeScope === "all") return true;
    const company = data.companies.find((item) => item.id === shop.companyId);
    return company?.companySlot === (activeScope === "slot1" ? 1 : 2);
  }) ?? [], [data, activeScope]);
  const selectedCompany = activeScope === "all" ? undefined : data?.companies.find((item) =>
    item.companySlot === (activeScope === "slot1" ? 1 : 2));
  const summaryItems = data?.summary.map((item) => ({
    label: summaryLabel(item.key, ar), value: formatSar(item.value, ar),
  })) ?? [];

  function update<K extends keyof Filters>(key: K, value: Filters[K]) {
    setFilters((previous) => ({ ...previous, [key]: value }));
  }

  function selectDataset(dataset: Dataset) {
    setFilters((previous) => ({ ...previous, dataset, columns: datasetColumns[dataset] }));
  }

  function toggleColumn(key: string) {
    setFilters((previous) => ({
      ...previous,
      columns: previous.columns.includes(key) ? previous.columns.filter((item) => item !== key) : [...previous.columns, key],
    }));
  }

  function runReport(event: FormEvent) {
    event.preventDefault();
    if (filters.type === "builder" && filters.columns.length === 0) {
      setError(t("Select at least one report column.", "اختر عمودًا واحدًا على الأقل."));
      return;
    }
    setLoading(true);
    setError("");
    setApplied({ ...filters });
  }

  async function excel() {
    if (!data) return;
    try {
      await exportToXlsx({
        fileName: `financial-report-${filters.type}-${activeScope}`,
        sheetName: "Financial report",
        columns: data.columns.map((column) => ({ key: column.key, header: ar ? column.ar : column.en, width: 22 })),
        rows: data.rows.map((row) => Object.fromEntries(data.columns.map((column) => {
          const value = cellValue(row, column.key, ar);
          return [column.key, currencyKeys.has(column.key) && /^-?\d+(?:\.\d{1,2})?$/.test(value) ? Number(value) : value];
        }))),
      });
    } catch (cause) {
      console.error("Could not export financial report:", cause);
      setError(t("Could not export this report.", "تعذر تصدير هذا التقرير."));
    }
  }

  const errors: Record<string, [string, string]> = {
    INVALID_DATE: ["Enter valid report dates.", "أدخل تواريخ صحيحة للتقرير."],
    INVALID_DATE_RANGE: ["The start date must not be after the end date.", "يجب ألا يتجاوز تاريخ البداية تاريخ النهاية."],
    INVALID_SCOPE: ["Choose a valid company scope.", "اختر نطاق شركة صالحًا."],
    INVALID_SHOP: ["Choose a shop in the selected company scope.", "اختر فرعًا ضمن نطاق الشركة المحدد."],
    INVALID_COLUMNS: ["Choose valid report columns.", "اختر أعمدة تقرير صالحة."],
    INVALID_REPORT: ["Choose a valid report.", "اختر تقريرًا صالحًا."],
    INVALID_DATASET: ["Choose a valid report source.", "اختر مصدر تقرير صالحًا."],
  };

  return <section className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><h1 className="text-2xl font-bold tracking-tight">{t("Financial Reports", "التقارير المالية")}</h1>
        <p className="mt-1 text-sm text-muted">{t("Financial position and performance", "المركز والأداء المالي")}</p></div>
      <div className="flex flex-wrap gap-1 rounded-xl border border-border bg-surface p-1 shadow-sm" role="group" aria-label={t("Company scope", "نطاق الشركة")}>
        {scopeOptions.map((scope) => {
          const label = scope === "all" ? t("All", "الكل") : nameForSlot(scope === "slot1" ? 1 : 2);
          return <button key={scope} type="button" aria-pressed={activeScope === scope} onClick={() => update("scope", scope)}
            className={`max-w-40 truncate rounded-lg px-3 py-2 text-sm font-semibold ${activeScope === scope ? "bg-brand-navy text-white" : "text-muted hover:bg-background"}`}>{label}</button>;
        })}
      </div>
    </div>

    <form onSubmit={runReport} className={`${cardClass} grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-6`}>
      <label className="text-sm">{t("Report", "التقرير")}
        <select className={inputClass} value={filters.type} onChange={(event) => update("type", event.target.value as ReportType)}>
          {(["executive-summary", "shop-pnl", "balance-sheet", "cash-flow", "budget-vs-actual", "vat-summary", "builder"] as const).map((type) =>
            <option key={type} value={type}>{reportTitle(type, ar)}</option>)}
        </select>
      </label>
      {filters.type === "builder" && <label className="text-sm">{t("Report source", "مصدر التقرير")}
        <select className={inputClass} value={filters.dataset} onChange={(event) => selectDataset(event.target.value as Dataset)}>
          {(["journal", "sales", "bills", "expenses", "budgets"] as const).map((dataset) => <option key={dataset} value={dataset}>
            {({ journal: t("General ledger", "دفتر الأستاذ"), sales: t("Sales", "المبيعات"), bills: t("Purchase bills", "فواتير المشتريات"),
              expenses: t("Expenses", "المصروفات"), budgets: t("Budgets", "الموازنات") })[dataset]}
          </option>)}
        </select>
      </label>}
      <label className="text-sm">{t("From", "من")}
        <input className={inputClass} type="date" value={filters.from} onChange={(event) => update("from", event.target.value)} />
      </label>
      <label className="text-sm">{t("To", "إلى")}
        <input className={inputClass} type="date" value={filters.to} onChange={(event) => update("to", event.target.value)} />
      </label>
      <label className="text-sm">{t("Shop", "الفرع")}
        <select className={inputClass} value={filters.shopId} onChange={(event) => update("shopId", event.target.value)}>
          <option value="">{t("All shops", "كل الفروع")}</option>
          {filteredShops.map((shop) => <option key={shop.id} value={shop.id}>{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</option>)}
        </select>
      </label>
      <div className="flex items-end gap-2"><button type="submit" className={`${buttonClass} bg-brand-gold text-brand-navy`} disabled={loading}>
        {t("Run report", "عرض التقرير")}</button></div>
      {filters.type === "builder" && <fieldset className="sm:col-span-2 xl:col-span-6">
        <legend className="mb-2 text-sm font-semibold">{t("Columns", "الأعمدة")}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">{Object.entries(datasetColumnLabels[filters.dataset]).map(([key, labels]) => <label key={key} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={filters.columns.includes(key)} onChange={() => toggleColumn(key)} />
          {ar ? labels[1] : labels[0]}
        </label>)}</div>
      </fieldset>}
    </form>

    {error && <p role="alert" className="text-status-danger">{errors[error]?.[ar ? 1 : 0] ?? t("Could not load this report. Please try again.", "تعذر تحميل التقرير. حاول مرة أخرى.")}</p>}
    {loading && <p role="status" className="text-muted">{t("Loading report...", "جارٍ تحميل التقرير...")}</p>}
    {data && !loading && <PrintLayout
      title={reportTitle(data.type, ar)}
      subtitle={data.type === "balance-sheet" ? `${t("As of", "كما في")} ${data.to}` : `${data.from} — ${data.to}`}
      reference={activeScope === "all" ? t("All companies", "جميع الشركات") : (ar ? selectedCompany?.nameAr : selectedCompany?.nameEn) ?? ""}
      company={selectedCompany}
      consolidated={activeScope === "all"}
      signatures
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h2 className="text-lg font-semibold">{reportTitle(data.type, ar)}</h2>
        <div className="flex gap-2">
          <button type="button" onClick={() => { try { exportToPdf(); } catch (cause) { console.error("Could not print financial report:", cause); setError(t("Could not open print options.", "تعذر فتح خيارات الطباعة.")); } }}
            className={buttonClass}>{t("Print / PDF", "طباعة / PDF")}</button>
          <button type="button" onClick={() => void excel()} className={buttonClass}>{t("Export Excel", "تصدير Excel")}</button>
        </div>
      </div>
      {summaryItems.length > 0 && <PrintSummary items={summaryItems} />}
      <section className="mt-4 overflow-x-auto rounded-xl border border-border bg-surface print:overflow-visible">
        <table className="w-full border-collapse text-start text-sm">
          <thead><tr>{data.columns.map((column) => <th key={column.key}
            data-print-numeric={currencyKeys.has(column.key) ? "" : undefined}
            data-print-code={["date", "month", "accountCode", "voucherNo", "billNumber"].includes(column.key) ? "" : undefined}
            className="border-b border-border p-3 text-start font-semibold">{ar ? column.ar : column.en}</th>)}</tr></thead>
          <tbody>{data.rows.map((row, index) => <tr key={index}>{data.columns.map((column) => {
            const value = cellValue(row, column.key, ar);
            const numeric = currencyKeys.has(column.key);
            return <td key={column.key} data-print-numeric={numeric ? "" : undefined}
              data-print-code={["date", "month", "accountCode", "voucherNo", "billNumber"].includes(column.key) ? "" : undefined}
              className={`border-b border-border p-3 ${numeric ? "tabular-nums" : ""}`}>{numeric ? formatSar(value, ar) : value}</td>;
          })}</tr>)}
          {!data.rows.length && <tr><td className="p-5 text-center text-muted" colSpan={Math.max(data.columns.length, 1)}>
            {t("No records for this period.", "لا توجد سجلات لهذه الفترة.")}
          </td></tr>}</tbody>
        </table>
      </section>
      {data.truncated && <p className="mt-2 text-sm text-muted">{t("Showing the first 1,000 records. Narrow the date range to view more.", "يتم عرض أول ١٬٠٠٠ سجل. قلّص الفترة لعرض المزيد.")}</p>}
    </PrintLayout>}
  </section>;
}
