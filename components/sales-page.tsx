"use client";

import { useCompanyLabels } from "@/components/company-labels";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { useLanguage, useManagerDashboard, useSessionUser } from "@/components/app-shell";
import { buttonClass, inputClass, primaryButtonClass } from "@/components/company-shared";
import { DocumentCard } from "@/components/document-card";
import { calculateCashVariance, cashDepositStatusLabels, cashVarianceLabels, cashVarianceStatus, expectedCash, isCashAmount, type CashVarianceStatus } from "@/lib/cash-control-calc";
import type { ManagerDeposit } from "@/lib/cash-control";
import { PrintLayout } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { calculateSales, type SalesCardType } from "@/lib/sales-calc";
import { Prisma } from "@prisma/client";
import type { ManagerSale, SaleRecord } from "@/lib/sales";
import { formatSalesMoney, salesSettlementLabels } from "@/lib/sales-shared";
import type { JsonSafe } from "@/lib/serialize";

type Sale = JsonSafe<SaleRecord>;
type SaleRow = Sale | JsonSafe<ManagerSale>;
type Shop = { id: string; shopCode: string; nameEn: string; nameAr: string; status: string; settlementType: string; company: { companySlot: number; nameEn: string; nameAr: string; vatTrn: string; crNumber: string; logoUrl: string | null } };
type Channel = { id: string; nameEn: string; nameAr: string; channelType: string; commissionPercent: string };
type Options = { shops: Shop[]; companies: Shop["company"][]; cardTypes: SalesCardType[]; channels: Channel[]; branchCashExpenses?: string;
  rates?: { type: SalesCardType; ratePct: string; vatPct: string }[] };
type Summary = { gross: string; cash: string; card: string; mdr: string; settlement: string; channels: string; commission: string; vat: string; receivable: string };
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
    VARIANCE_NOTE_REQUIRED: ["Enter a short note explaining the cash difference.", "أدخل ملاحظة قصيرة توضح فرق النقد."],
    INVALID_CASH_COUNT: ["Enter a valid counted cash amount.", "أدخل مبلغ نقد معدود صحيحًا."],
    SALE_HAS_DEPOSITS: ["This sale is linked to a bank deposit.", "هذه المبيعات مرتبطة بإيداع بنكي."],
    INVALID_DEPOSIT_AMOUNT: ["Enter a valid deposit amount.", "أدخل مبلغ إيداع صحيحًا."],
    BANK_REQUIRED: ["Enter the bank name or account.", "أدخل اسم البنك أو الحساب."],
    FILE_TOO_LARGE: ["Choose an image no larger than 5 MB.", "اختر صورة لا تتجاوز ٥ ميجابايت."],
  };
  return messages[code]?.[ar ? 1 : 0] ?? (ar ? "تعذر إكمال العملية. يرجى المحاولة مجددًا." : "Could not complete the request. Please try again.");
}

function VarianceBadge({ status, ar }: { status: CashVarianceStatus; ar: boolean }) {
  const tone = status === "MATCHED" ? "border-status-success text-status-success" : status === "SHORTAGE" ? "border-status-danger text-status-danger" : "border-brand-gold text-brand-gold";
  return <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${tone}`}>{cashVarianceLabels[status][ar ? 1 : 0]}</span>;
}

function SaleForm({ shops, initial, defaultShop, onSaved, onCancel, manager = false }: {
  shops: Shop[]; initial?: Sale; defaultShop?: string; onSaved: () => void; onCancel?: () => void; manager?: boolean;
}) {
  const { language } = useLanguage(), ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [shopId, setShopId] = useState(initial?.shopId ?? defaultShop ?? shops.find((shop) => shop.status === "ACTIVE")?.id ?? "");
  const [saleDate, setSaleDate] = useState(initial?.saleDate.slice(0, 10) ?? today);
  const [cash, setCash] = useState(initial?.cashAmt ?? "0");
  const [actual, setActual] = useState(initial?.actualCashCounted ?? "");
  const [varianceNote, setVarianceNote] = useState(initial?.varianceNote ?? "");
  const [cashExpenses, setCashExpenses] = useState("0.00");
  const [cards, setCards] = useState(() => makeCards(initial));
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [cardTypes, setCardTypes] = useState<SalesCardType[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [rates, setRates] = useState<NonNullable<Options["rates"]>>([]);
  const [channelValues, setChannelValues] = useState<Record<string, { amount: string; driverName: string; referenceNote: string }>>(() =>
    Object.fromEntries((initial?.channelBreakdowns ?? []).map((item) => [item.salesChannelId, {
      amount: item.grossAmount, driverName: item.driverName ?? "", referenceNote: item.referenceNote ?? "",
    }])));
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [ratesLoading, setRatesLoading] = useState(!!shopId && !!saleDate);
  const [savedId, setSavedId] = useState("");
  const expected = isCashAmount(cash || "0") ? expectedCash(cash || "0", cashExpenses) : null;
  const variance = expected && actual !== "" && isCashAmount(actual) ? calculateCashVariance(actual, expected) : null;
  const invalidActual = actual !== "" && !isCashAmount(actual);
  const noteMissing = !!variance?.status && variance.status !== "MATCHED" && !varianceNote.trim();
  const data = JSON.stringify({ shopId, saleDate, cash, actualCashCounted: actual === "" ? null : actual, varianceNote: varianceNote.trim() || null, cards, channels: Object.entries(channelValues).map(([channelId, value]) => ({ channelId, ...value })) });
  const unavailable = types.filter((type) => !cardTypes.includes(type) && Number(cards[type]) > 0);
  const unavailableChannels = Object.keys(channelValues).filter((id) => !channels.some((c) => c.id === id) && Number(channelValues[id].amount) > 0);
  const preview = useMemo(() => {
    try {
      return { totals: calculateSales({ cash: cash || "0", cards: Object.fromEntries(types.map((type) => [type, {
        amount: cards[type] || "0", ratePct: rates.find((r) => r.type === type)?.ratePct ?? "0", vatPct: "15",
      }])) as Parameters<typeof calculateSales>[0]["cards"],
      channels: channels.map((c) => ({ channelId: c.id, amount: channelValues[c.id]?.amount || "0", commissionPct: c.commissionPercent })) }), invalid: false };
    } catch (cause) {
      if (cause instanceof Error && ["INVALID_SALES_AMOUNT", "INVALID_SALES_RATE"].includes(cause.message)) return { totals: null, invalid: true };
      throw cause;
    }
  }, [cash, cards, rates, channels, channelValues]);
  useEffect(() => {
    if (!shopId || !saleDate) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setRatesLoading(true);
      fetch(`/api/sales/options?${new URLSearchParams({ shopId, saleDate })}`, { signal: controller.signal, cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) throw new Error(await apiErrorText(response));
          return response.json() as Promise<Options>;
        }).then(({ cardTypes: available, channels: availableChannels, rates: availableRates, branchCashExpenses }) => {
          if (controller.signal.aborted) return;
          setCashExpenses(branchCashExpenses ?? "0.00");
          setCardTypes(available);
          setChannels(availableChannels); setRates(availableRates ?? []);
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
    {!ratesLoading && unavailableChannels.length > 0 && <div role="alert" className="text-status-danger">
      {t("An entered channel is no longer active for this company.", "إحدى القنوات المدخلة لم تعد نشطة لهذه الشركة.")}
      <button type="button" className="ms-2 underline" onClick={() => setChannelValues((old) => Object.fromEntries(Object.entries(old).filter(([id]) => !unavailableChannels.includes(id))))}>
        {t("Clear unavailable amounts", "مسح المبالغ غير المتاحة")}</button></div>}
    <fieldset disabled={saving || !!savedId || ratesLoading} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label>{t("Shop", "الفرع")}<select className={inputClass} required value={shopId} onChange={(e) => { const next = e.target.value; if (next === shopId) return; setRatesLoading(!!next && !!saleDate); setShopId(next); setChannelValues({}); }}>
          <option value="">{t("Select shop", "اختر الفرع")}</option>{shops.filter((shop) => shop.status === "ACTIVE").map((shop) =>
            <option key={shop.id} value={shop.id}>{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</option>)}</select></label>
        <label>{t("Sale date", "تاريخ المبيعات")}<input className={inputClass} type="date" required value={saleDate} onChange={(e) => { const next = e.target.value; if (next === saleDate) return; setRatesLoading(!!next && !!shopId); setSaleDate(next); }} /></label>
        <label>{t("Cash (SAR)", "النقد (ر.س)")}<input className={`${inputClass} tabular-nums`} type="number" inputMode="decimal" min="0" step="0.01" required value={cash} onChange={(e) => setCash(e.target.value)} /></label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">{cardTypes.map((type) =>
        <label key={type} className="rounded border border-border p-3 font-semibold">{type}
          <input className={`${inputClass} tabular-nums`} type="number" inputMode="decimal" min="0" step="0.01" required value={cards[type]} onChange={(e) => setCards({ ...cards, [type]: e.target.value })} /></label>)}</div>
      {channels.length > 0 && <div className="grid gap-3 sm:grid-cols-2">{channels.map((channel) => {
        const value = channelValues[channel.id] ?? { amount: "0", driverName: "", referenceNote: "" };
        const line = preview.totals?.channels.find((item) => item.channelId === channel.id);
        const change = (key: keyof typeof value, text: string) => setChannelValues((old) => ({ ...old, [channel.id]: { ...value, [key]: text } }));
        return <div key={channel.id} className="space-y-2 rounded-lg border border-border p-3">
          <label className="font-semibold">{ar ? channel.nameAr : channel.nameEn}
            <input className={`${inputClass} tabular-nums`} type="number" inputMode="decimal" min="0" step="0.01" required value={value.amount} onChange={(e) => change("amount", e.target.value)} /></label>
          <p className="text-sm text-muted tabular-nums">{t("Commission", "العمولة")}: {channel.commissionPercent}% · {line?.commission ?? "—"} {t("SAR", "ر.س")}</p>
          <p className="text-sm tabular-nums">{t("Net receivable", "صافي المستحق")}: {line?.netReceivable ?? "—"} {t("SAR", "ر.س")}</p>
          {channel.channelType === "OWN_COD" && <label className="block text-sm">{t("Driver name", "اسم السائق")}<input className={inputClass} maxLength={150} value={value.driverName} onChange={(e) => change("driverName", e.target.value)} /></label>}
          <label className="block text-sm">{t("Reference / note", "مرجع / ملاحظة")}<input className={inputClass} maxLength={300} value={value.referenceNote} onChange={(e) => change("referenceNote", e.target.value)} /></label>
        </div>;
      })}</div>}
      <div className="grid gap-3 rounded-lg border border-brand-gold/60 p-3 sm:grid-cols-3">
        <p>{t("Expected cash", "النقد المتوقع")}<strong className="mt-1 block tabular-nums">{expected ? `${formatSalesMoney(expected.toFixed(2))} ${t("SAR", "ر.س")}` : "—"}</strong>
          {new Prisma.Decimal(cashExpenses).gt(0) && <span className="block text-xs text-muted tabular-nums">{t("After same-day branch cash expenses", "بعد مصروفات الفرع النقدية لنفس اليوم")}: {formatSalesMoney(cashExpenses)}</span>}</p>
        <label>{t("Actual cash counted (SAR)", "النقد المعدود فعليًا (ر.س)")}
          <input className={`${inputClass} tabular-nums`} type="number" inputMode="decimal" min="0" step="0.01" required={!initial} placeholder={initial ? t("Optional", "اختياري") : undefined}
            aria-invalid={invalidActual} value={actual} onChange={(e) => setActual(e.target.value)} /></label>
        <div>{t("Cash variance", "فرق النقد")}
          {variance?.status ? <p className="mt-1 flex items-center gap-2"><VarianceBadge status={variance.status} ar={ar} />
            <strong className="tabular-nums">{formatSalesMoney(variance.variance.toFixed(2))} {t("SAR", "ر.س")}</strong></p> : <p className="mt-1 text-muted">—</p>}</div>
        {variance?.status && variance.status !== "MATCHED" && <label className="sm:col-span-3">{t("Variance note", "ملاحظة الفرق")}
          <input className={inputClass} required maxLength={300} value={varianceNote} onChange={(e) => setVarianceNote(e.target.value)} /></label>}
      </div>
    </fieldset>
    {invalidActual && <p role="alert" className="text-status-danger">{errorText("INVALID_CASH_COUNT", ar)}</p>}
    {preview.invalid && <p role="alert" className="text-status-danger">{errorText("INVALID_SALES_AMOUNT", ar)}</p>}
    {preview.totals && !ratesLoading && <div className="grid gap-2 rounded-lg bg-background p-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
      {[[t("Gross total sales", "إجمالي المبيعات"), preview.totals.totalGross],
        [t("Delivery commissions", "عمولات التوصيل"), preview.totals.channelCommission],
        [t("Sales before VAT", "المبيعات قبل الضريبة"), preview.totals.netSales],
        [t("Output VAT", "ضريبة المخرجات"), preview.totals.outputVat],
        [manager ? t("Net after delivery commissions", "الصافي بعد عمولات التوصيل") : t("Net receivable", "صافي المستحق"),
          new Prisma.Decimal(preview.totals.cash).plus(preview.totals.netSettlement).plus(preview.totals.channelNetReceivable).toFixed(2)]]
        .map(([label, value]) => <p key={label}>{label}<strong className="mt-1 block tabular-nums">{formatSalesMoney(value)} {t("SAR", "ر.س")}</strong></p>)}
    </div>}
    <label className="block">{t("Z-report", "تقرير الإقفال")}
      <input className={inputClass} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
    <div className="flex flex-wrap gap-2"><button className={buttonClass} type="submit" disabled={saving || ratesLoading || (!savedId && (preview.invalid || invalidActual || noteMissing || optionsFailed || unavailable.length > 0 || unavailableChannels.length > 0))}>{saving ? t("Saving...", "جارٍ الحفظ...") : savedId ? t("Retry upload", "إعادة رفع الملف") : t("Save sale", "حفظ المبيعات")}</button>
      {onCancel && <button className={buttonClass} type="button" onClick={onCancel} disabled={saving}>{t("Close", "إغلاق")}</button>}</div>
  </form>;
}

export function SalesPage({ manager }: { manager: boolean }) {
  const { nameForSlot, lockedScope, scopeOptions } = useCompanyLabels();
  const { language } = useLanguage(), ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const { selectedShop } = useManagerDashboard();
  const isAdmin = useSessionUser()?.role === "FULL_ACCESS_ADMIN";
  const [shops, setShops] = useState<Shop[]>([]), [rows, setRows] = useState<SaleRow[]>([]);
  const [companies, setCompanies] = useState<Shop["company"][]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [scopeState, setScope] = useState("all"), [shopId, setShopId] = useState(""), [from, setFrom] = useState(""), [to, setTo] = useState("");
  const scope = lockedScope ?? scopeState;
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
    const query = new URLSearchParams(manager ? { shopId: selectedShop?.id ?? "" } : { scope, shopId, from, to, status, settlementType: settlement, search });
    fetch(`/api/sales?${query}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(await apiErrorText(response));
      return response.json() as Promise<{ rows: SaleRow[]; summary: Summary | null }>;
    }).then((result) => { if (!controller.signal.aborted) { setRows(result.rows); setSummary(result.summary); setLoading(false); } })
      .catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load sales:", cause); setError(cause instanceof Error ? cause.message : "LOAD_FAILED"); setRows([]); setSummary(null); setLoading(false); } });
    return () => controller.abort();
  }, [scope, shopId, from, to, status, settlement, search, revision, manager, selectedShop?.id]);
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
  const varianceText = (value: string | null) => {
    const status = cashVarianceStatus(value);
    return status && value !== null ? `${cashVarianceLabels[status][ar ? 1 : 0]}${status === "MATCHED" ? "" : ` ${formatSalesMoney(value)}`}` : "—";
  };
  const columns = [
    { key: "date", header: t("Date", "التاريخ") }, { key: "shop", header: t("Shop", "الفرع") },
    ...(!manager ? [{ key: "company", header: t("VAT company", "الشركة الضريبية") }] : []), { key: "gross", header: t("Gross", "الإجمالي") },
    { key: "cash", header: t("Cash", "النقد") }, { key: "variance", header: t("Cash variance", "فرق النقد") }, ...(!manager ? [{ key: "card", header: t("Bank receivable", "المستحق البنكي") }] : []), { key: "status", header: t("Status", "الحالة") },
    ...(!manager ? [{ key: "channels", header: t("Channel sales", "مبيعات القنوات") },
      { key: "commission", header: t("Delivery commissions", "عمولات التوصيل") },
      { key: "vat", header: t("Output VAT", "ضريبة المخرجات") }, { key: "receivable", header: t("Net receivable", "صافي المستحق") }] : []),
  ];
  const exportRows = rows.map((row) => ({ date: row.saleDate.slice(0, 10), shop: `${row.shop.shopCode} — ${ar ? row.shop.nameAr : row.shop.nameEn}`,
    company: "company" in row ? (ar ? row.company.nameAr : row.company.nameEn) : "", gross: formatSalesMoney(row.totalGross), cash: formatSalesMoney(row.cashAmt), variance: varianceText(row.cashVariance), card: "netSettlement" in row ? formatSalesMoney(row.netSettlement) : "",
    status: row.isLocked ? t("Locked", "مقفل") : t("Open", "مفتوح"),
    channels: "channelGross" in row ? formatSalesMoney(row.channelGross) : "", commission: "channelCommission" in row ? formatSalesMoney(row.channelCommission) : "",
    vat: "outputVat" in row ? formatSalesMoney(row.outputVat) : "",
    receivable: "netSettlement" in row ? formatSalesMoney(new Prisma.Decimal(row.cashAmt).plus(row.netSettlement).plus(row.channelGross).minus(row.channelCommission).toFixed(2)) : "",
  }));
  const company = scope === "all" ? undefined : companies.find((item) => item.companySlot === (scope === "slot1" ? 1 : 2));
  const numericColumns = ["gross", "cash", "card", "channels", "commission", "vat", "receivable"];
  const table = <table className="w-full border-collapse text-start text-sm tabular-nums"><thead><tr>{columns.map((col) => <th key={col.key} data-print-numeric={numericColumns.includes(col.key) ? "" : undefined} data-print-code={col.key === "date" ? "" : undefined} className="border-b border-border p-2 text-start">{col.header}</th>)}
    <th className="border-b border-border p-2 text-start print:hidden">{t("Actions", "الإجراءات")}</th></tr></thead><tbody>
    {rows.map((row, i) => <tr key={row.id}>{columns.map((col) => <td key={col.key} data-print-numeric={numericColumns.includes(col.key) ? "" : undefined} data-print-code={col.key === "date" ? "" : undefined} className="border-b border-border p-2">{exportRows[i][col.key as keyof typeof exportRows[number]]}</td>)}
      <td className="border-b border-border p-2 print:hidden"><div className="flex flex-wrap gap-2">
        {!manager && <Link className="underline" href={`/sales/${row.id}`}>{t("Open", "فتح")}</Link>}
        {!manager && "company" in row && !row.isLocked && <><button type="button" className="underline" onClick={() => setEditing(row)}>{t("Edit", "تعديل")}</button>
          <button type="button" className="underline" onClick={() => void lock(row)}>{t("Verify & lock", "اعتماد وإقفال")}</button>
          {isAdmin && <button type="button" className="underline" onClick={() => void remove(row)}>{t("Delete", "حذف")}</button>}</>}
        {!row.isLocked && <label className="cursor-pointer underline">{t("Upload Z-report", "رفع التقرير")}<input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => {
          const file = event.target.files?.[0]; if (file) void upload(row, file); event.target.value = "";
        }} /></label>}
      </div></td></tr>)}
    {!rows.length && <tr><td className="p-3" colSpan={columns.length + 1}>{loading ? t("Loading...", "جارٍ التحميل...") : t("No sales found.", "لا توجد مبيعات.")}</td></tr>}
    </tbody>{!manager && summary && <tfoot className="hidden print:table-footer-group"><tr>{columns.map((col) => <td key={col.key} data-print-numeric={numericColumns.includes(col.key) ? "" : undefined} className="border-t p-2 font-bold">{col.key === "date" ? t("Total", "الإجمالي") : col.key === "card" ? formatSalesMoney(summary.settlement) : col.key in summary ? formatSalesMoney(summary[col.key as keyof Summary]) : ""}</td>)}<td className="print:hidden" /></tr></tfoot>}</table>;
  const excel = async () => {
    try { await exportToXlsx({ columns, rows: exportRows, fileName: "daily-sales", sheetName: "Daily sales" }); }
    catch (cause) { console.error("Could not export sales:", cause); setError("EXPORT_FAILED"); }
  };
  return <section>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{t("Daily Sales & POS Settlement", "المبيعات اليومية وتسوية نقاط البيع")}</h1>
      {!manager && <div className="flex flex-wrap gap-2"><button type="button" className={primaryButtonClass} onClick={() => setEditing("new")}>{t("Add sale", "إضافة مبيعات")}</button>
        <button type="button" className={buttonClass} onClick={() => { try { exportToPdf(); } catch (cause) { console.error(cause); setError("PRINT_FAILED"); } }}>{t("Print A4", "طباعة A4")}</button>
        <button type="button" className={buttonClass} onClick={() => void excel()}>{t("Export Excel", "تصدير Excel")}</button></div>}</div>
    {error && <p role="alert" className="mb-4 text-status-danger">{errorText(error, ar)}</p>}
    {editing && shops.length === 0 && (
      <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-gold/60 bg-surface p-4 text-sm">
        <p>{t("Create at least one active shop before recording daily sales.", "أنشئ فرعًا نشطًا واحدًا على الأقل قبل تسجيل المبيعات اليومية.")}</p>
        <div className="flex items-center gap-2">
          {isAdmin && <Link href="/shops" className={primaryButtonClass}>{t("Go to Shops", "الانتقال إلى الفروع")}</Link>}
          {!manager && <button type="button" className={buttonClass} onClick={() => setEditing(null)}>{t("Dismiss", "إغلاق")}</button>}
        </div>
      </div>
    )}
    {editing && shops.length > 0 && <SaleForm key={editing === "new" ? `new-${manager ? selectedShop?.id : ""}-${revision}` : editing.id}
      shops={shops} manager={manager} initial={editing === "new" ? undefined : editing} defaultShop={manager ? selectedShop?.id : undefined}
      onSaved={() => { setError(""); setEditing(manager ? "new" : null); refresh(); }} onCancel={manager ? undefined : () => setEditing(null)} />}
    {!manager && <><div className="mb-4 flex gap-2 rounded bg-brand-navy p-2">{scopeOptions.map((item) => <button key={item} type="button" title={item === "all" ? t("All", "الكل") : nameForSlot(item === "slot1" ? 1 : 2)} onClick={() => { setScope(item); setShopId(""); }} className={`max-w-56 truncate rounded px-3 py-2 font-semibold ${scope === item ? "bg-brand-gold text-brand-navy" : "text-white"}`}>{item === "all" ? t("All", "الكل") : nameForSlot(item === "slot1" ? 1 : 2)}</button>)}</div>
      {summary && <div className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">{[[t("Gross sales", "إجمالي المبيعات"), summary.gross], [t("Cash", "النقد"), summary.cash], [t("Card gross", "إجمالي البطاقات"), summary.card], [t("MDR + VAT", "الرسوم والضريبة"), summary.mdr], [t("Bank receivable", "المستحق البنكي"), summary.settlement],
        [t("Channel sales", "مبيعات القنوات"), summary.channels], [t("Delivery commissions", "عمولات التوصيل"), summary.commission],
        [t("Output VAT", "ضريبة المخرجات"), summary.vat], [t("Net receivable", "صافي المستحق"), summary.receivable]]
        .map(([label, amount]) => <div key={label} className="rounded border border-border bg-surface p-3"><p>{label}</p><strong className="tabular-nums">{formatSalesMoney(amount)} SAR</strong></div>)}</div>}</>}
    {!manager && <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
      <label>{t("Shop", "الفرع")}<select className={inputClass} value={shopId} onChange={(e) => setShopId(e.target.value)}><option value="">{manager ? t("All assigned shops", "كل الفروع المعينة") : t("All shops", "كل الفروع")}</option>{shops.filter((shop) => scope === "all" || shop.company.companySlot === (scope === "slot1" ? 1 : 2)).map((shop) => <option key={shop.id} value={shop.id}>{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</option>)}</select></label>
      <label>{t("From", "من")}<input className={inputClass} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <label>{t("To", "إلى")}<input className={inputClass} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      {!manager && <><label>{t("Status", "الحالة")}<select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("All", "الكل")}</option><option value="OPEN">{t("Open", "مفتوح")}</option><option value="LOCKED">{t("Locked", "مقفل")}</option></select></label>
        <label>{t("Settlement type", "نوع التسوية")}<select className={inputClass} value={settlement} onChange={(e) => setSettlement(e.target.value)}><option value="">{t("All", "الكل")}</option>{Object.entries(salesSettlementLabels).map(([key, label]) => <option key={key} value={key}>{label[ar ? 1 : 0]}</option>)}</select></label></>}
      <label>{t("Search", "بحث")}<input className={inputClass} value={search} maxLength={200} onChange={(e) => setSearch(e.target.value)} /></label>
    </div>}
    {manager && <h2 className="mb-3 font-semibold">{t("Latest 5 submissions", "آخر ٥ إدخالات")}</h2>}
    <div className="overflow-x-auto rounded border border-border bg-surface">{table}</div>
    {manager && shops.length > 0 && <ManagerDeposits shops={shops} defaultShop={selectedShop?.id} />}
    {!manager && <div className="print-only"><PrintLayout title={`${t("Daily sales", "المبيعات اليومية")} — ${scope === "all" ? t("All / Consolidated", "الكل / موحد") : nameForSlot(scope === "slot1" ? 1 : 2)}`} company={company} consolidated={scope === "all"}
      subtitle={[shops.find((shop) => shop.id === shopId)?.shopCode, from, to].filter(Boolean).join(" · ")}>
      {summary && <div data-print-summary className="mb-4 flex flex-wrap gap-4">{[[t("Gross sales", "إجمالي المبيعات"), summary.gross], [t("Cash", "النقد"), summary.cash], [t("Card gross", "إجمالي البطاقات"), summary.card], [t("MDR + VAT", "الرسوم والضريبة"), summary.mdr], [t("Bank receivable", "المستحق البنكي"), summary.settlement],
        [t("Delivery commissions", "عمولات التوصيل"), summary.commission], [t("Output VAT", "ضريبة المخرجات"), summary.vat], [t("Net receivable", "صافي المستحق"), summary.receivable]]
        .map(([label, amount]) => <span key={label}>{label}: {formatSalesMoney(amount)} {t("SAR", "ر.س")}</span>)}</div>}{table}</PrintLayout></div>}
  </section>;
}

function ManagerDeposits({ shops, defaultShop }: { shops: Shop[]; defaultShop?: string }) {
  const { language } = useLanguage(), ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const active = shops.filter((shop) => shop.status === "ACTIVE");
  const blank = () => ({ shopId: defaultShop ?? active[0]?.id ?? "", depositDate: today(), amount: "", bankNameOrAccount: "", referenceNo: "", depositedByName: "", notes: "" });
  const [form, setForm] = useState(blank);
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<JsonSafe<ManagerDeposit>[]>([]);
  const [saving, setSaving] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState(""), [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/cash-deposits", { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(await apiErrorText(response));
      return response.json() as Promise<{ rows: JsonSafe<ManagerDeposit>[] }>;
    }).then((result) => { if (!controller.signal.aborted) setRows(result.rows); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load deposits:", cause); setError("LOAD_FAILED"); } });
    return () => controller.abort();
  }, [revision]);
  const set = (key: keyof ReturnType<typeof blank>, value: string) => setForm((old) => ({ ...old, [key]: value }));
  const validAmount = isCashAmount(form.amount) && new Prisma.Decimal(form.amount).gt(0);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const body = new FormData();
      body.set("payload", JSON.stringify(form));
      if (file) body.set("file", file);
      const response = await fetch("/api/cash-deposits", { method: "POST", body });
      if (!response.ok) throw new Error(await apiErrorText(response));
      setForm(blank()); setFile(null); setNotice(t("Deposit submitted for verification.", "تم إرسال الإيداع للتحقق.")); setRevision((value) => value + 1);
    } catch (cause) {
      console.error("Could not submit deposit:", cause);
      setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
    } finally { setSaving(false); }
  }
  return <div className="mt-8 space-y-4">
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-border bg-surface p-4">
      <h2 className="text-xl font-semibold">{t("Bank cash deposit", "إيداع نقدي بنكي")}</h2>
      {error && <p role="alert" className="text-status-danger">{errorText(error, ar)}</p>}
      {notice && <p role="status" className="text-status-success">{notice}</p>}
      <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label>{t("Shop", "الفرع")}<select className={inputClass} required value={form.shopId} onChange={(e) => set("shopId", e.target.value)}>
          {active.map((shop) => <option key={shop.id} value={shop.id}>{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</option>)}</select></label>
        <label>{t("Deposit date", "تاريخ الإيداع")}<input className={inputClass} type="date" required value={form.depositDate} onChange={(e) => set("depositDate", e.target.value)} /></label>
        <label>{t("Amount (SAR)", "المبلغ (ر.س)")}<input className={`${inputClass} tabular-nums`} type="number" inputMode="decimal" min="0.01" step="0.01" required value={form.amount} onChange={(e) => set("amount", e.target.value)} /></label>
        <label>{t("Bank / account", "البنك / الحساب")}<input className={inputClass} required maxLength={150} value={form.bankNameOrAccount} onChange={(e) => set("bankNameOrAccount", e.target.value)} /></label>
        <label>{t("Reference no.", "رقم المرجع")}<input className={inputClass} maxLength={100} value={form.referenceNo} onChange={(e) => set("referenceNo", e.target.value)} /></label>
        <label>{t("Deposited by", "أودع بواسطة")}<input className={inputClass} maxLength={150} value={form.depositedByName} onChange={(e) => set("depositedByName", e.target.value)} /></label>
        <label className="sm:col-span-2">{t("Notes", "ملاحظات")}<input className={inputClass} maxLength={500} value={form.notes} onChange={(e) => set("notes", e.target.value)} /></label>
        <div className="max-w-xs"><DocumentCard label={t("Deposit slip", "إيصال الإيداع")} galleryLabel={t("Gallery / File", "المعرض / ملف")} file={file} onChoose={setFile} onRemove={() => setFile(null)} /></div>
      </fieldset>
      <button className={buttonClass} type="submit" disabled={saving || !validAmount || !form.shopId}>{saving ? t("Saving...", "جارٍ الحفظ...") : t("Submit deposit", "إرسال الإيداع")}</button>
    </form>
    <h2 className="font-semibold">{t("Latest 5 deposits", "آخر ٥ إيداعات")}</h2>
    <div className="overflow-x-auto rounded border border-border bg-surface"><table className="w-full border-collapse text-start text-sm tabular-nums"><thead><tr>
      {[t("Date", "التاريخ"), t("Shop", "الفرع"), t("Amount", "المبلغ"), t("Bank / account", "البنك / الحساب"), t("Status", "الحالة"), t("Slip", "الإيصال")].map((label) => <th key={label} className="border-b border-border p-2 text-start">{label}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>
        <td className="border-b border-border p-2">{row.depositDate.slice(0, 10)}</td>
        <td className="border-b border-border p-2">{row.shop.shopCode} — {ar ? row.shop.nameAr : row.shop.nameEn}</td>
        <td className="border-b border-border p-2">{formatSalesMoney(row.amount)} {t("SAR", "ر.س")}</td>
        <td className="border-b border-border p-2">{row.bankNameOrAccount}{row.referenceNo ? ` · ${row.referenceNo}` : ""}</td>
        <td className="border-b border-border p-2">{cashDepositStatusLabels[row.status][ar ? 1 : 0]}{row.status === "REJECTED" && row.rejectionReason && <span className="block text-xs text-status-danger">{row.rejectionReason}</span>}</td>
        <td className="border-b border-border p-2">{row.slipImageUrl ? <a href={row.slipImageUrl} target="_blank" rel="noreferrer"><Image src={row.slipImageUrl} alt={t("Deposit slip", "إيصال الإيداع")} width={48} height={48} unoptimized className="h-12 w-12 rounded border border-border object-cover" /></a> : "—"}</td>
      </tr>)}
      {!rows.length && <tr><td className="p-3" colSpan={6}>{t("No deposits yet.", "لا توجد إيداعات بعد.")}</td></tr>}</tbody></table></div>
  </div>;
}