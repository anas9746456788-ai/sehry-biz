"use client";

import { useCompanyLabels } from "@/components/company-labels";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLanguage, useManagerDashboard, useSessionUser } from "@/components/app-shell";
import { BillQrScanner } from "@/components/bill-qr-scanner";
import { buttonClass, inputClass, primaryButtonClass } from "@/components/company-shared";
import { PrintLayout, type PrintCompany } from "@/components/print-layout";
import { SupplierForm, type Supplier } from "@/components/suppliers-page";
import { calculateBill } from "@/lib/bills-calc";
import { billPaymentLabels } from "@/lib/bills-labels";
import type { BillRecord, managerBill } from "@/lib/bills";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import type { JsonSafe } from "@/lib/serialize";

type Bill = JsonSafe<BillRecord>;
type Row = Bill | JsonSafe<ReturnType<typeof managerBill>>;
type Shop = { id: string; shopCode: string; nameEn: string; nameAr: string; status: string; company?: { companySlot: number } };
type Company = PrintCompany & { companySlot: number };
function formatFixedSar(value: string) {
  const num = Number(value);
  return `${Number.isFinite(num) ? num.toFixed(2) : value} SAR`;
}
function today() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
async function getError(response: Response) { const result = await response.json() as { error?: string }; return result.error ?? `HTTP_${response.status}`; }

function BillForm({ shops, suppliers, setSuppliers, initial, defaultShop, manager, onSaved, onCancel }: {
  shops: Shop[]; suppliers: Supplier[]; setSuppliers: (rows: Supplier[]) => void; initial?: Bill; defaultShop?: string; manager: boolean; onSaved: () => void; onCancel?: () => void;
}) {
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [shopId, setShopId] = useState(initial?.shopId ?? defaultShop ?? shops.find((s) => s.status === "ACTIVE")?.id ?? "");
  const [supplierId, setSupplierId] = useState(initial?.supplierId ?? ""), [billNumber, setBillNumber] = useState(initial?.billNumber ?? "");
  const [billDate, setBillDate] = useState(initial?.billDate.slice(0, 10) ?? today), [amount, setAmount] = useState(initial?.totalAmount ?? "");
  const [basis, setBasis] = useState<"NET" | "GROSS">("GROSS"), [taxable, setTaxable] = useState(initial ? Number(initial.taxAmount) > 0 : true);
  const [paymentMethod, setPaymentMethod] = useState(initial?.paymentMethod ?? "CASH"), [qrRawTlv, setQrRawTlv] = useState(initial?.qrRawTlv ?? "");
  const [file, setFile] = useState<File | null>(null), [savedId, setSavedId] = useState(""), [adding, setAdding] = useState(false);
  const [error, setError] = useState(""), [qrWarning, setQrWarning] = useState(""), [saving, setSaving] = useState(false);
  let totals: ReturnType<typeof calculateBill> | null = null;
  try { totals = calculateBill(amount, basis, taxable); } catch { /* Incomplete input is shown without a preview. */ }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    try {
      let id = savedId;
      if (!id) {
        const response = await fetch(initial ? `/api/bills/${initial.id}` : "/api/bills", { method: initial ? "PATCH" : "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ shopId, supplierId, billNumber, billDate, amount, basis, taxable, paymentMethod, qrRawTlv }) });
        if (!response.ok) throw new Error(await getError(response));
        id = ((await response.json()) as Row).id; setSavedId(id);
      }
      if (file) {
        const form = new FormData(); form.set("billId", id); form.set("file", file);
        const response = await fetch("/api/bills/upload", { method: "POST", body: form });
        if (!response.ok) throw new Error(`UPLOAD:${await getError(response)}`);
      }
      onSaved();
    } catch (cause) { console.error("Could not save bill:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
    finally { setSaving(false); }
  }
  return <form onSubmit={submit} className="mb-4 space-y-4 rounded-xl border border-border bg-surface p-4">
    <h2 className="text-xl font-semibold">{initial ? t("Edit bill", "تعديل الفاتورة") : t("Add bill", "إضافة فاتورة")}</h2>
    {error && <p role="alert" className="text-status-danger">{error === "DUPLICATE_BILL" ? t("This supplier invoice already exists for this company.", "فاتورة المورد موجودة بالفعل لهذه الشركة.") : error.startsWith("UPLOAD:") ? t("Bill saved; attachment failed. Retry upload.", "تم حفظ الفاتورة، لكن فشل المرفق. أعد المحاولة.") : error === "QR_MISMATCH" ? t("The code does not match the supplier, date or amounts. Check the invoice.", "الرمز لا يطابق المورد أو التاريخ أو المبالغ. تحقق من الفاتورة.") : t("Could not save the bill. Check the details.", "تعذر حفظ الفاتورة. تحقق من البيانات.")}</p>}
    {qrWarning && <p role="alert" className="text-status-warning">{qrWarning}</p>}
    <fieldset disabled={saving || !!savedId} className="space-y-3">
      <BillQrScanner onScan={(invoice, raw) => {
        const taxableValue = calculateBill(invoice.vat, "NET", false).gross !== "0.00";
        const calculated = calculateBill(invoice.total, "GROSS", taxableValue);
        const actualVat = calculateBill(invoice.vat, "NET", false).gross;
        setBillDate(invoice.timestamp.slice(0, 10)); setAmount(invoice.total); setBasis("GROSS"); setTaxable(taxableValue); setQrRawTlv(raw);
        const match = suppliers.find((s) => s.vatTrn === invoice.vatNumber); setSupplierId(match?.id ?? "");
        setQrWarning(calculated.tax !== actualVat ? t("The invoice tax differs from the calculated tax. Check the amount before saving.", "ضريبة الفاتورة تختلف عن الضريبة المحسوبة. تحقق من المبلغ قبل الحفظ.") :
          !match ? t("Supplier not found. Select a supplier.", "المورد غير موجود. اختر موردًا.") : "");
      }} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label>{t("Shop", "الفرع")}<select required className={inputClass} value={shopId} onChange={(e) => setShopId(e.target.value)}><option value="">{t("Select shop", "اختر الفرع")}</option>{shops.filter((s) => s.status === "ACTIVE").map((s) => <option key={s.id} value={s.id}>{s.shopCode} — {ar ? s.nameAr : s.nameEn}</option>)}</select></label>
        <label>{t("Supplier", "المورد")}<span className="flex items-center gap-2"><select required className={inputClass} value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setQrRawTlv(""); }}><option value="">{t("Select supplier", "اختر المورد")}</option>{suppliers.filter((s) => !s.status || s.status === "ACTIVE" || s.id === supplierId).map((s) => <option key={s.id} value={s.id}>{ar ? s.nameAr || s.nameEn : s.nameEn}</option>)}</select>
          {!manager && <button type="button" className={`${buttonClass} shrink-0`} onClick={() => setAdding(true)}>+ {t("Add", "إضافة")}</button>}</span></label>
        <label>{t("Bill number", "رقم الفاتورة")}<input className={inputClass} required maxLength={80} value={billNumber} onChange={(e) => setBillNumber(e.target.value)} /></label>
        <label>{t("Bill date", "تاريخ الفاتورة")}<input type="date" className={inputClass} required value={billDate} onChange={(e) => { setBillDate(e.target.value); setQrRawTlv(""); }} /></label>
        <label>{t("Amount basis", "أساس المبلغ")}<select className={inputClass} value={basis} onChange={(e) => { setBasis(e.target.value === "NET" ? "NET" : "GROSS"); setQrRawTlv(""); }}><option value="GROSS">{t("Total including VAT", "الإجمالي شامل الضريبة")}</option><option value="NET">{t("Before VAT", "قبل الضريبة")}</option></select></label>
        <label>{t("Amount", "المبلغ")}<input className={inputClass} type="number" inputMode="decimal" step="0.01" min="0" required value={amount} onChange={(e) => { setAmount(e.target.value); setQrWarning(""); setQrRawTlv(""); }} /></label>
        <label>{t("VAT", "الضريبة")}<select className={inputClass} value={taxable ? "15" : "0"} onChange={(e) => { setTaxable(e.target.value === "15"); setQrWarning(""); setQrRawTlv(""); }}><option value="15">15%</option><option value="0">0%</option></select></label>
        <label>{t("Payment method", "طريقة الدفع")}<select className={inputClass} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}><option value="CASH">{t("Cash", "نقد")}</option><option value="CARD">{t("Card", "بطاقة")}</option><option value="TRANSFER">{t("Transfer", "تحويل")}</option><option value="CREDIT">{t("Credit", "آجل")}</option></select></label>
      </div>
      {totals && <div className="grid gap-2 sm:grid-cols-3"><p>{t("Before VAT", "قبل الضريبة")}: {totals.net}</p><p>{t("VAT", "الضريبة")}: {totals.tax}</p><p>{t("Total", "الإجمالي")}: {totals.gross} SAR</p></div>}
    </fieldset>
    {adding && createPortal(<div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto"><SupplierForm onCancel={() => setAdding(false)} onSaved={(s) => { setSuppliers([...suppliers, s]); setSupplierId(s.id); setAdding(false); }} /></div></div>, document.body)}
    <label className="block">{t("Bill attachment", "مرفق الفاتورة")}<input className={inputClass} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" capture="environment" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
    <div className="flex gap-2"><button className={buttonClass} disabled={saving || (!savedId && !totals)}>{saving ? t("Saving...", "جارٍ الحفظ...") : savedId ? t("Retry upload", "إعادة رفع المرفق") : t("Save", "حفظ")}</button>
      {onCancel && <button type="button" className={buttonClass} onClick={onCancel}>{t("Cancel", "إلغاء")}</button>}</div>
  </form>;
}

export function BillsPage({ manager }: { manager: boolean }) {
  const { nameForSlot, lockedScope, scopeOptions } = useCompanyLabels();
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const { selectedShop } = useManagerDashboard();
  const isAdmin = useSessionUser()?.role === "FULL_ACCESS_ADMIN";
  const [shops, setShops] = useState<Shop[]>([]), [companies, setCompanies] = useState<Company[]>([]), [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [rows, setRows] = useState<Row[]>([]), [summary, setSummary] = useState<{ count: number; net: string; tax: string; gross: string } | null>(null);
  const [scopeState, setScope] = useState("all"), [shopId, setShopId] = useState(""), [supplierId, setSupplierId] = useState("");
  const scope = lockedScope ?? scopeState;
  const [from, setFrom] = useState(""), [to, setTo] = useState(""), [status, setStatus] = useState(""), [paymentMethod, setPaymentMethod] = useState(""), [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Bill | "new" | null>(manager ? "new" : null), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([fetch("/api/bills/options", { signal: controller.signal }), fetch("/api/suppliers", { signal: controller.signal })]).then(async ([a, b]) => {
      if (!a.ok || !b.ok) throw new Error("OPTIONS_FAILED");
      const options = await a.json() as { shops: Shop[]; companies: Company[] };
      setShops(options.shops); setCompanies(options.companies); setSuppliers(await b.json() as Supplier[]);
    }).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error(cause); setError("load"); } });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController(), query = manager ? new URLSearchParams({ recent: "1" }) : new URLSearchParams({ scope, shopId, supplierId, from, to, status, paymentMethod, search });
    fetch(`/api/bills?${query}`, { signal: controller.signal, cache: "no-store" }).then(async (r) => { if (!r.ok) throw new Error(await getError(r)); return r.json() as Promise<{ rows: Row[]; summary: typeof summary }>; })
      .then((data) => { setRows(data.rows); setSummary(data.summary); }).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error(cause); setError("load"); } });
    return () => controller.abort();
  }, [manager, scope, shopId, supplierId, from, to, status, paymentMethod, search, revision]);
  async function action(row: Row, action: "LOCK" | "DELETE") {
    if (!window.confirm(action === "LOCK" ? t("Lock this bill?", "هل تريد إقفال الفاتورة؟") : t("Delete this bill?", "هل تريد حذف الفاتورة؟"))) return;
    try {
      const r = await fetch(`/api/bills/${row.id}`, action === "LOCK" ? { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) } : { method: "DELETE" });
      if (!r.ok) throw new Error(await getError(r)); setRevision((n) => n + 1);
    } catch (cause) { console.error(cause); setError("action"); }
  }
  const columns = [{ key: "date", header: t("Date", "التاريخ") }, { key: "number", header: t("Bill number", "رقم الفاتورة") },
    { key: "shop", header: t("Shop", "الفرع") }, { key: "supplier", header: t("Supplier", "المورد") }, { key: "net", header: t("Before VAT", "قبل الضريبة") },
    { key: "tax", header: t("VAT", "الضريبة") }, { key: "gross", header: t("Total", "الإجمالي") }, { key: "status", header: t("Status", "الحالة") }];
  const data = rows.map((r) => ({ date: r.billDate.slice(0, 10), number: r.billNumber, shop: ar ? r.shop.nameAr : r.shop.nameEn,
    supplier: ar ? r.supplier.nameAr || r.supplier.nameEn : r.supplier.nameEn, net: r.amountExclTax, tax: r.taxAmount, gross: r.totalAmount, status: r.isLocked ? t("Locked", "مقفل") : t("Open", "مفتوح") }));
  const table = <table className="w-full text-start text-sm"><thead><tr>{columns.map((c) => <th key={c.key} data-print-numeric={["net", "tax", "gross"].includes(c.key) ? "" : undefined} data-print-code={["date", "number"].includes(c.key) ? "" : undefined} className="border-b border-border p-2 text-start">{c.header}</th>)}{!manager && <th className="border-b border-border p-2 text-start print:hidden">{t("Actions", "الإجراءات")}</th>}</tr></thead><tbody>
    {rows.map((row, i) => <tr key={row.id}>{columns.map((c) => <td key={c.key} data-print-numeric={["net", "tax", "gross"].includes(c.key) ? "" : undefined} data-print-code={["date", "number"].includes(c.key) ? "" : undefined} className="border-b border-border p-2">{data[i][c.key as keyof typeof data[number]]}</td>)}
      {!manager && <td className="border-b border-border p-2 print:hidden"><div className="flex gap-2"><Link className="underline" href={`/bills/${row.id}`}>{t("Open", "فتح")}</Link>
        {"company" in row && !row.isLocked && <><button className="underline" onClick={() => setEditing(row)}>{t("Edit", "تعديل")}</button><button className="underline" onClick={() => void action(row, "LOCK")}>{t("Lock", "إقفال")}</button>{isAdmin && <button className="underline" onClick={() => void action(row, "DELETE")}>{t("Delete", "حذف")}</button>}</>}</div></td>}</tr>)}</tbody>
    {!manager && summary && <tfoot className="hidden print:table-footer-group"><tr>{columns.map((c) => <td key={c.key} data-print-numeric={["net", "tax", "gross"].includes(c.key) ? "" : undefined} className="border-t p-2 font-bold">{c.key === "date" ? t("Total", "الإجمالي") : c.key === "net" ? summary.net : c.key === "tax" ? summary.tax : c.key === "gross" ? summary.gross : ""}</td>)}<td className="print:hidden" /></tr></tfoot>}</table>;
  return <section><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">{t("Purchase Bills", "فواتير المشتريات")}</h1>
    {!manager && <div className="flex gap-2"><button type="button" className={primaryButtonClass} onClick={() => setEditing("new")}>{t("Add bill", "إضافة فاتورة")}</button><button type="button" className={buttonClass} onClick={() => exportToPdf()}>{t("Print A4", "طباعة A4")}</button>
      <button type="button" className={buttonClass} onClick={() => void exportToXlsx({ columns, rows: data, fileName: "purchase-bills", sheetName: "Purchase bills" }).catch((cause) => { console.error(cause); setError("export"); })}>{t("Export Excel", "تصدير Excel")}</button></div>}</div>
    {error && <p role="alert" className="text-status-danger">{t("Could not complete the request.", "تعذر إكمال العملية.")}</p>}
    {editing && shops.length === 0 && (
      <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-gold/60 bg-surface p-4 text-sm">
        <p>{t("Create at least one active shop before adding a purchase bill.", "أنشئ فرعًا نشطًا واحدًا على الأقل قبل إضافة فاتورة مشتريات.")}</p>
        <div className="flex items-center gap-2">
          {isAdmin && <Link href="/shops" className={primaryButtonClass}>{t("Go to Shops", "الانتقال إلى الفروع")}</Link>}
          {!manager && <button type="button" className={buttonClass} onClick={() => setEditing(null)}>{t("Dismiss", "إغلاق")}</button>}
        </div>
      </div>
    )}
    {editing && shops.length > 0 && <BillForm key={editing === "new" ? `new-${manager ? selectedShop?.id : ""}-${revision}` : editing.id} shops={shops} suppliers={suppliers} setSuppliers={setSuppliers} manager={manager}
      initial={editing === "new" ? undefined : editing} defaultShop={manager ? selectedShop?.id : undefined} onSaved={() => { setEditing(manager ? "new" : null); setRevision((n) => n + 1); }} onCancel={manager ? undefined : () => setEditing(null)} />}
    {!manager && <><div className="mb-4 flex gap-2 rounded bg-brand-navy p-2">{scopeOptions.map((item) => <button key={item} type="button" title={item === "all" ? t("All", "الكل") : nameForSlot(item === "slot1" ? 1 : 2)} onClick={() => { setScope(item); setShopId(""); }} className={`max-w-56 truncate rounded px-3 py-2 font-semibold ${scope === item ? "bg-brand-gold text-brand-navy" : "text-white"}`}>{item === "all" ? t("All", "الكل") : nameForSlot(item === "slot1" ? 1 : 2)}</button>)}</div>
      {summary && <div className="mb-4 grid gap-2 sm:grid-cols-4">{[[t("Bills", "الفواتير"), String(summary.count)], [t("Before VAT", "قبل الضريبة"), formatFixedSar(summary.net)], [t("Input VAT", "ضريبة المدخلات"), formatFixedSar(summary.tax)], [t("Total", "الإجمالي"), formatFixedSar(summary.gross)]].map(([label, amount]) => <div key={label} className="rounded border border-border bg-surface p-3">{label}<p className="font-bold tabular-nums">{amount}</p></div>)}</div>}</>}
    {!manager && <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <label>{t("Shop", "الفرع")}<select className={inputClass} value={shopId} onChange={(e) => setShopId(e.target.value)}><option value="">{t("All", "الكل")}</option>{shops.filter((s) => scope === "all" || s.company?.companySlot === (scope === "slot1" ? 1 : 2)).map((s) => <option key={s.id} value={s.id}>{s.shopCode} — {ar ? s.nameAr : s.nameEn}</option>)}</select></label>
      <label>{t("Supplier", "المورد")}<select className={inputClass} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">{t("All", "الكل")}</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{ar ? s.nameAr || s.nameEn : s.nameEn}</option>)}</select></label>
      <label>{t("From", "من")}<input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} /></label><label>{t("To", "إلى")}<input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} /></label>
      <label>{t("Status", "الحالة")}<select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("All", "الكل")}</option><option value="OPEN">{t("Open", "مفتوح")}</option><option value="LOCKED">{t("Locked", "مقفل")}</option><option value="PAID">{t("Paid", "مدفوع")}</option><option value="UNPAID">{t("Unpaid", "غير مدفوع")}</option></select></label>
      <label>{t("Payment method", "طريقة الدفع")}<select className={inputClass} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}><option value="">{t("All", "الكل")}</option>{Object.entries(billPaymentLabels).map(([p, labels]) => <option key={p} value={p}>{labels[ar ? 1 : 0]}</option>)}</select></label>
      <label>{t("Search", "بحث")}<input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
    </div>}
    {manager ? <section aria-labelledby="recent-bills" className="rounded-xl border border-border bg-surface p-4">
      <h2 id="recent-bills" className="mb-3 text-lg font-semibold">{t("Recent Bills", "أحدث الفواتير")}</h2>
      {rows.length ? <ul className="divide-y divide-border">{rows.map((row) => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
        <div><p className="font-semibold">{row.billNumber}</p><p className="text-sm text-muted">{ar ? row.supplier.nameAr || row.supplier.nameEn : row.supplier.nameEn} · {ar ? row.shop.nameAr : row.shop.nameEn}</p></div>
        <div className="text-end"><p className="font-semibold">{row.totalAmount} SAR</p><p className="text-sm text-muted">{row.billDate.slice(0, 10)}</p></div>
      </li>)}</ul> : <p>{t("No bills found.", "لا توجد فواتير.")}</p>}
    </section> : <div className="overflow-x-auto rounded border border-border bg-surface p-3">{table}{!rows.length && <p>{t("No bills found.", "لا توجد فواتير.")}</p>}</div>}
    {!manager && <div className="print-only"><PrintLayout title={t("Purchase Bills", "فواتير المشتريات")} company={companies.find((c) => scope !== "all" && c.companySlot === (scope === "slot1" ? 1 : 2))} consolidated={scope === "all"}
      subtitle={[scope === "all" ? t("All companies", "كل الشركات") : nameForSlot(scope === "slot1" ? 1 : 2), shops.find((s) => s.id === shopId)?.shopCode, from, to].filter(Boolean).join(" · ")}>
      {scope === "all" && <p className="mb-3 font-semibold">{t("All / Consolidated", "الكل / موحد")}</p>}
      {summary && <div data-print-summary className="mb-4 flex flex-wrap gap-4">{[[t("Bills", "الفواتير"), String(summary.count)], [t("Before VAT", "قبل الضريبة"), summary.net], [t("Input VAT", "ضريبة المدخلات"), summary.tax], [t("Total", "الإجمالي"), summary.gross]].map(([label, amount]) => <span key={label}>{label}: {amount}</span>)}</div>}{table}</PrintLayout></div>}
  </section>;
}
