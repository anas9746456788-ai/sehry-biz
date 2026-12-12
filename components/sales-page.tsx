"use client";

import { useCompanyLabels } from "@/components/company-labels";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLanguage, useManagerDashboard } from "@/components/app-shell";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import type { SalesCardType } from "@/lib/sales-calc";
import type { ManagerSale, SaleRecord } from "@/lib/sales";
import { formatSalesMoney, salesSettlementLabels } from "@/lib/sales-shared";
import type { JsonSafe } from "@/lib/serialize";

type Sale = JsonSafe<SaleRecord>;
type SaleRow = Sale | JsonSafe<ManagerSale>;
type Shop = { id: string; shopCode: string; nameEn: string; nameAr: string; status: string; settlementType: string; company: { companySlot: number; nameEn: string; nameAr: string; vatTrn: string; crNumber: string; logoUrl: string | null } };
type Options = { shops: Shop[]; companies: Shop["company"][]; cardTypes: SalesCardType[] };
type Summary = { gross: string; cash: string; card: string; mdr: string; settlement: string };
const types: SalesCardType[] = ["MADA", "VISA", "MASTERCARD", "AMEX", "OTHER"];
const cardKeys = {
  MADA: ["madaGross", "madaRatePct"], VISA: ["visaGross", "visaRatePct"],
  MASTERCARD: ["mcGross", "mcRatePct"], AMEX: ["amexGross", "amexRatePct"], OTHER: ["otherCardGross", "otherRatePct"],
} as const;
function today() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (key: string) => parts.find((item) => item.type === key)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
function makeCards(sale?: Sale): Record<SalesCardType, string> {
  return Object.fromEntries(types.map((type) => [type, sale ? sale[cardKeys[type][0]] : "0"])) as Record<SalesCardType, string>;
}
async function apiErrorText(response: Response) {
  const data = await response.json() as { error?: string };
  return data.error ?? `HTTP_${response.status}`;
}
function errorText(code: string, ar: boolean) {
  const messages: Record<string, [string, string]> = {
    DUPLICATE_SALE: ["A sale already exists for this shop and date.", "توجد مبيعات لهذا الفرع في هذا التاريخ."],
    SALE_LOCKED: ["This sale is locked.", "هذا السجل مقفل."],
    UNSUPPORTED_MDR_VAT: ["Please check the payment settings.", "يرجى مراجعة إعدادات الدفع."],
    CARD_NOT_CONFIGURED: ["A payment type is no longer available. Please check the payment settings.", "أحد أنواع الدفع لم يعد متاحًا. يرجى مراجعة إعدادات الدفع."],
    INVALID_SALES_AMOUNT: ["Enter valid non-negative amounts with at most two decimal places.", "أدخل مبالغ صحيحة غير سالبة بمنزلتين عشريتين كحد أقصى."],
    INVALID_SALES_RATE: ["Please check the payment settings.", "يرجى مراجعة إعدادات الدفع."],
    ACCESS_DENIED: ["You do not have access to this shop.", "ليس لديك صلاحية لهذا الفرع."],
  };
  return messages[code]?.[ar ? 1 : 0] ?? (ar ? "تعذر إكمال العملية. يرجى المحاولة مجددًا." : "Could not complete the request. Please try again.");
}

function SaleForm({ shops, initial, defaultShop, onSaved, onCancel }: {
  shops: Shop[]; initial?: Sale; defaultShop?: string; onSaved: () => void; onCancel?: () => void;
}) {
  const { language } = useLanguage(), ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [shopId, setShopId] = useState(initial?.shopId ?? defaultShop ?? shops.find((shop) => shop.status === "ACTIVE")?.id ?? "");
  const [saleDate, setSaleDate] = useState(initial?.saleDate.slice(0, 10) ?? today);
  const [cash, setCash] = useState(initial?.cashAmt ?? "0");
  const [cards, setCards] = useState(() => makeCards(initial));
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [cardTypes, setCardTypes] = useState<SalesCardType[]>([]);
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [ratesLoading, setRatesLoading] = useState(!!shopId && !!saleDate);
  const [savedId, setSavedId] = useState("");
  const data = JSON.stringify({ shopId, saleDate, cash, cards });
  const unavailable = types.filter((type) => !cardTypes.includes(type) && Number(cards[type]) > 0);
  useEffect(() => {
    if (!shopId || !saleDate) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setRatesLoading(true);
      fetch(`/api/sales/options?${new URLSearchParams({ shopId, saleDate })}`, { signal: controller.signal, cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) throw new Error(await apiErrorText(response));
          return response.json() as Promise<Options>;
        }).then(({ cardTypes: available }) => {
          if (controller.signal.aborted) return;
          setCardTypes(available);
          setOptionsFailed(false);
          setRatesLoading(false);
        }).catch((cause: unknown) => {
          if (!controller.signal.aborted) { console.error("Could not load payment options:", cause); setError("RATE_LOAD_FAILED"); setOptionsFailed(true); setRatesLoading(false); }
        });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [shopId, saleDate]);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    try {
      let id = savedId;
      if (!id) {
        const response = await fetch(initial ? `/api/sales/${initial.id}` : "/api/sales", {
          method: initial ? "PATCH" : "POST", headers: { "content-type": "application/json" }, body: data,
        });
        if (!response.ok) throw new Error(await apiErrorText(response));
        id = ((await response.json()) as Sale).id;
        setSavedId(id);
      }
      if (file) {
        const form = new FormData(); form.set("saleId", id); form.set("file", file);
        const response = await fetch("/api/sales/upload-zreport", { method: "POST", body: form });
        if (!response.ok) throw new Error(`UPLOAD:${await apiErrorText(response)}`);
      }
      onSaved();
    } catch (cause) {
      console.error("Could not save sale:", cause);
      setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
    } finally { setSaving(false); }
  }
  return <form onSubmit={submit} className="mb-5 space-y-4 rounded-xl border border-border bg-surface p-4">
    <h2 className="text-xl font-semibold">{initial ? t("Edit daily sale", "تعديل المبيعات اليومية") : t("New daily sale", "مبيعات يومية جديدة")}</h2>
    {error && <p role="alert" className="text-status-danger">{error.startsWith("UPLOAD:") ? t("Sale saved, but attachment failed. Retry upload: ", "تم حفظ المبيعات، لكن فشل إرفاق الملف. أعد المحاولة: ") + errorText(error.slice(7), ar) : errorText(error, ar)}</p>}
    {ratesLoading && <p role="status" className="text-muted">{t("Loading payment options...", "جارٍ تحميل خيارات الدفع...")}</p>}
    {!ratesLoading && unavailable.length > 0 && <div role="alert" className="text-status-danger">
      {t("Some entered payment types are unavailable.", "بعض أنواع الدفع المدخلة غير متاحة.")}
      <button type="button" className="ms-2 underline" onClick={() => setCards((old) => ({ ...old, ...Object.fromEntries(unavailable.map((type) => [type, "0"])) }))}>
        {t("Clear unavailable amounts", "مسح المبالغ غير المتاحة")}</button>
    </div>}
    <fieldset disabled={saving || !!savedId || ratesLoading} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label>{t("Shop", "الفرع")}<select className={inputClass} required value={shopId} onChange={(e) => { setRatesLoading(!!e.target.value && !!saleDate); setShopId(e.target.value); }}>
          <option value="">{t("Select shop", "اختر الفرع")}</option>{shops.filter((shop) => shop.status === "ACTIVE").map((shop) =>
            <option key={shop.id} value={shop.id}>{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</option>)}</select></label>
        <label>{t("Sale date", "تاريخ المبيعات")}<input className={inputClass} type="date" required value={saleDate} onChange={(e) => { setRatesLoading(!!e.target.value && !!shopId); setSaleDate(e.target.value); }} /></label>
        <label>{t("Cash (SAR)", "النقد (ر.س)")}<input className={inputClass} type="number" inputMode="decimal" min="0" step="0.01" required value={cash} onChange={(e) => setCash(e.target.value)} /></label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">{cardTypes.map((type) =>
        <label key={type} className="rounded border border-border p-3 font-semibold">{type}
          <input className={inputClass} type="number" inputMode="decimal" min="0" step="0.01" required value={cards[type]} onChange={(e) => setCards({ ...cards, [type]: e.target.value })} /></label>)}</div>
    </fieldset>
    <label className="block">{t("Z-report", "تقرير الإقفال")}
      <input className={inputClass} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
    <div className="flex flex-wrap gap-2"><button className={buttonClass} type="submit" disabled={saving || ratesLoading || (!savedId && (optionsFailed || unavailable.length > 0))}>{saving ? t("Saving...", "جارٍ الحفظ...") : savedId ? t("Retry upload", "إعادة رفع الملف") : t("Save sale", "حفظ المبيعات")}</button>
      {onCancel && <button className={buttonClass} type="button" onClick={onCancel} disabled={saving}>{t("Close", "إغلاق")}</button>}</div>
  </form>;
}

export function SalesPage({ manager }: { manager: boolean }) {
  const { nameForSlot } = useCompanyLabels();
  const { language } = useLanguage(), ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const { selectedShop } = useManagerDashboard();
  const [shops, setShops] = useState<Shop[]>([]), [rows, setRows] = useState<SaleRow[]>([]);
  const [companies, setCompanies] = useState<Shop["company"][]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [scope, setScope] = useState("all"), [shopId, setShopId] = useState(""), [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [status, setStatus] = useState(""), [settlement, setSettlement] = useState(""), [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Sale | "new" | null>(manager ? "new" : null);
  const [error, setError] = useState(""), [revision, setRevision] = useState(0), [loading, setLoading] = useState(true);
  const refresh = () => setRevision((value) => value + 1);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/sales/options", { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(await apiErrorText(response));
      return response.json() as Promise<Options>;
    }).then((result) => { if (!controller.signal.aborted) { setShops(result.shops); setCompanies(result.companies); } })
      .catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load shops:", cause); setError("SHOPS_LOAD_FAILED"); } });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ scope, shopId, from, to, status, settlementType: settlement, search });
    fetch(`/api/sales?${query}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(await apiErrorText(response));
      return response.json() as Promise<{ rows: SaleRow[]; summary: Summary | null }>;
    }).then((result) => { if (!controller.signal.aborted) { setRows(result.rows); setSummary(result.summary); setLoading(false); } })
      .catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load sales:", cause); setError(cause instanceof Error ? cause.message : "LOAD_FAILED"); setRows([]); setSummary(null); setLoading(false); } });
    return () => controller.abort();
  }, [scope, shopId, from, to, status, settlement, search, revision]);
  async function lock(sale: SaleRow) {
    if (!window.confirm(t("Lock this sale? It cannot be edited afterwards.", "هل تريد إقفال السجل؟ لا يمكن تعديله بعد ذلك."))) return;
    try {
      const response = await fetch(`/api/sales/${sale.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "LOCK" }) });
      if (!response.ok) throw new Error(await apiErrorText(response));
      refresh();
    } catch (cause) { console.error("Could not lock sale:", cause); setError(cause instanceof Error ? cause.message : "LOCK_FAILED"); }
  }
  async function remove(sale: SaleRow) {
    if (!window.confirm(t("Delete this unlocked sale permanently?", "هل تريد حذف سجل المبيعات المفتوح نهائيًا؟"))) return;
    try {
      const response = await fetch(`/api/sales/${sale.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error(await apiErrorText(response));
      refresh();
    } catch (cause) { console.error("Could not delete sale:", cause); setError(cause instanceof Error ? cause.message : "DELETE_FAILED"); }
  }
  async function upload(sale: SaleRow, file: File) {
    try {
      const form = new FormData(); form.set("saleId", sale.id); form.set("file", file);
      const response = await fetch("/api/sales/upload-zreport", { method: "POST", body: form });
      if (!response.ok) throw new Error(await apiErrorText(response));
      refresh();
    } catch (cause) { console.error("Could not upload Z-report:", cause); setError(cause instanceof Error ? cause.message : "UPLOAD_FAILED"); }
  }
  const columns = [
    { key: "date", header: t("Date", "التاريخ") }, { key: "shop", header: t("Shop", "الفرع") },
    ...(!manager ? [{ key: "company", header: t("VAT company", "الشركة الضريبية") }] : []), { key: "gross", header: t("Gross", "الإجمالي") },
    { key: "cash", header: t("Cash", "النقد") }, ...(!manager ? [{ key: "card", header: t("Bank receivable", "المستحق البنكي") }] : []), { key: "status", header: t("Status", "الحالة") },
  ];
  const exportRows = rows.map((row) => ({ date: row.saleDate.slice(0, 10), shop: `${row.shop.shopCode} — ${ar ? row.shop.nameAr : row.shop.nameEn}`,
    company: "company" in row ? (ar ? row.company.nameAr : row.company.nameEn) : "", gross: formatSalesMoney(row.totalGross), cash: formatSalesMoney(row.cashAmt), card: "netSettlement" in row ? formatSalesMoney(row.netSettlement) : "",
    status: row.isLocked ? t("Locked", "مقفل") : t("Open", "مفتوح") }));
  const company = scope === "all" ? undefined : companies.find((item) => item.companySlot === (scope === "slot1" ? 1 : 2));
  const table = <table className="w-full border-collapse text-start text-sm"><thead><tr>{columns.map((col) => <th key={col.key} data-print-numeric={["gross", "cash", "card"].includes(col.key) ? "" : undefined} data-print-code={col.key === "date" ? "" : undefined} className="border-b border-border p-2 text-start">{col.header}</th>)}
    <th className="border-b border-border p-2 text-start print:hidden">{t("Actions", "الإجراءات")}</th></tr></thead><tbody>
    {rows.map((row, i) => <tr key={row.id}>{columns.map((col) => <td key={col.key} data-print-numeric={["gross", "cash", "card"].includes(col.key) ? "" : undefined} data-print-code={col.key === "date" ? "" : undefined} className="border-b border-border p-2">{exportRows[i][col.key as keyof typeof exportRows[number]]}</td>)}
      <td className="border-b border-border p-2 print:hidden"><div className="flex flex-wrap gap-2">
        {!manager && <Link className="underline" href={`/sales/${row.id}`}>{t("Open", "فتح")}</Link>}
        {!manager && "company" in row && !row.isLocked && <><button type="button" className="underline" onClick={() => setEditing(row)}>{t("Edit", "تعديل")}</button>
          <button type="button" className="underline" onClick={() => void lock(row)}>{t("Verify & lock", "اعتماد وإقفال")}</button>
          <button type="button" className="underline" onClick={() => void remove(row)}>{t("Delete", "حذف")}</button></>}
        {!row.isLocked && <label className="cursor-pointer underline">{t("Upload Z-report", "رفع التقرير")}<input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => {
          const file = event.target.files?.[0]; if (file) void upload(row, file); event.target.value = "";
        }} /></label>}
      </div></td></tr>)}
    {!rows.length && <tr><td className="p-3" colSpan={columns.length + 1}>{loading ? t("Loading...", "جارٍ التحميل...") : t("No sales found.", "لا توجد مبيعات.")}</td></tr>}
    </tbody>{!manager && summary && <tfoot className="hidden print:table-footer-group"><tr>{columns.map((col) => <td key={col.key} data-print-numeric={["gross", "cash", "card"].includes(col.key) ? "" : undefined} className="border-t p-2 font-bold">{col.key === "date" ? t("Total", "الإجمالي") : col.key === "gross" ? formatSalesMoney(summary.gross) : col.key === "cash" ? formatSalesMoney(summary.cash) : col.key === "card" ? formatSalesMoney(summary.settlement) : ""}</td>)}<td className="print:hidden" /></tr></tfoot>}</table>;
  const excel = async () => {
    try { await exportToXlsx({ columns, rows: exportRows, fileName: "daily-sales", sheetName: "Daily sales" }); }
    catch (cause) { console.error("Could not export sales:", cause); setError("EXPORT_FAILED"); }
  };
  return <section>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{t("Daily Sales & POS Settlement", "المبيعات اليومية وتسوية نقاط البيع")}</h1>
      {!manager && <div className="flex flex-wrap gap-2"><button className={buttonClass} onClick={() => setEditing("new")}>{t("Add sale", "إضافة مبيعات")}</button>
        <button className={buttonClass} onClick={() => { try { exportToPdf(); } catch (cause) { console.error(cause); setError("PRINT_FAILED"); } }}>{t("Print A4", "طباعة A4")}</button>
        <button className={buttonClass} onClick={() => void excel()}>{t("Export Excel", "تصدير Excel")}</button></div>}</div>
    {error && <p role="alert" className="mb-4 text-status-danger">{errorText(error, ar)}</p>}
    {editing && shops.length > 0 && <SaleForm key={editing === "new" ? `new-${manager ? selectedShop?.id : ""}-${revision}` : editing.id}
      shops={shops} initial={editing === "new" ? undefined : editing} defaultShop={manager ? selectedShop?.id : undefined}
      onSaved={() => { setError(""); setEditing(manager ? "new" : null); refresh(); }} onCancel={manager ? undefined : () => setEditing(null)} />}
    {!manager && <><div className="mb-4 flex gap-2 rounded bg-brand-navy p-2">{["all", "slot1", "slot2"].map((item) => <button key={item} type="button" title={item === "all" ? t("All", "الكل") : nameForSlot(item === "slot1" ? 1 : 2)} onClick={() => { setScope(item); setShopId(""); }} className={`max-w-56 truncate rounded px-3 py-2 font-semibold ${scope === item ? "bg-brand-gold text-brand-navy" : "text-white"}`}>{item === "all" ? t("All", "الكل") : nameForSlot(item === "slot1" ? 1 : 2)}</button>)}</div>
      {summary && <div className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">{[[t("Gross sales", "إجمالي المبيعات"), summary.gross], [t("Cash", "النقد"), summary.cash], [t("Card gross", "إجمالي البطاقات"), summary.card], [t("MDR + VAT", "الرسوم والضريبة"), summary.mdr], [t("Bank receivable", "المستحق البنكي"), summary.settlement]].map(([label, amount]) => <div key={label} className="rounded border border-border bg-surface p-3"><p>{label}</p><strong>{formatSalesMoney(amount)} SAR</strong></div>)}</div>}</>}
    <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
      <label>{t("Shop", "الفرع")}<select className={inputClass} value={shopId} onChange={(e) => setShopId(e.target.value)}><option value="">{manager ? t("All assigned shops", "كل الفروع المعينة") : t("All shops", "كل الفروع")}</option>{shops.filter((shop) => scope === "all" || shop.company.companySlot === (scope === "slot1" ? 1 : 2)).map((shop) => <option key={shop.id} value={shop.id}>{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</option>)}</select></label>
      <label>{t("From", "من")}<input className={inputClass} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <label>{t("To", "إلى")}<input className={inputClass} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      {!manager && <><label>{t("Status", "الحالة")}<select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("All", "الكل")}</option><option value="OPEN">{t("Open", "مفتوح")}</option><option value="LOCKED">{t("Locked", "مقفل")}</option></select></label>
        <label>{t("Settlement type", "نوع التسوية")}<select className={inputClass} value={settlement} onChange={(e) => setSettlement(e.target.value)}><option value="">{t("All", "الكل")}</option>{Object.entries(salesSettlementLabels).map(([key, label]) => <option key={key} value={key}>{label[ar ? 1 : 0]}</option>)}</select></label></>}
      <label>{t("Search", "بحث")}<input className={inputClass} value={search} maxLength={200} onChange={(e) => setSearch(e.target.value)} /></label>
    </div>
    <div className="overflow-x-auto rounded border border-border bg-surface">{table}</div>
    {!manager && <div className="print-only"><PrintLayout title={`${t("Daily sales", "المبيعات اليومية")} — ${scope === "all" ? t("All / Consolidated", "الكل / موحد") : nameForSlot(scope === "slot1" ? 1 : 2)}`} company={company} consolidated={scope === "all"}
      subtitle={[shops.find((shop) => shop.id === shopId)?.shopCode, from, to].filter(Boolean).join(" · ")}>
      {summary && <div data-print-summary className="mb-4 flex flex-wrap gap-4">{[[t("Gross sales", "إجمالي المبيعات"), summary.gross], [t("Cash", "النقد"), summary.cash], [t("Card gross", "إجمالي البطاقات"), summary.card], [t("MDR + VAT", "الرسوم والضريبة"), summary.mdr], [t("Bank receivable", "المستحق البنكي"), summary.settlement]].map(([label, amount]) => <span key={label}>{label}: {formatSalesMoney(amount)} SAR</span>)}</div>}{table}</PrintLayout></div>}
  </section>;
}
