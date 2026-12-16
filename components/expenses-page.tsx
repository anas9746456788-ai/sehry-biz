"use client";

import { useCompanyLabels } from "@/components/company-labels";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLanguage, useManagerDashboard, useSessionUser } from "@/components/app-shell";
import { buttonClass, inputClass, primaryButtonClass } from "@/components/company-shared";
import { DocumentCard } from "@/components/document-card";
import { PrintLayout, type PrintCompany } from "@/components/print-layout";
import { calculateExpense } from "@/lib/expenses-calc";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import type { ExpenseRecord, managerExpense } from "@/lib/expenses";
import type { JsonSafe } from "@/lib/serialize";

type Expense = JsonSafe<ExpenseRecord>;
type Row = Expense | JsonSafe<ReturnType<typeof managerExpense>>;
type Shop = { id: string; shopCode: string; nameEn: string; nameAr: string; status: string; companyId?: string; company?: { companySlot: number } };
type Category = { id: string; nameEn: string; nameAr: string };
type Company = PrintCompany & { id: string; companySlot: number };
type Account = { id: string; accountCode: string; nameEn: string; nameAr: string; isActive: boolean };
type Options = { shops: Shop[]; categories: Category[]; companies: Company[] };
type References = {
  employees: { id: string; empCode: string; nameEn: string; nameAr: string; shop: { companyId: string } }[];
  vehicles: { id: string; vehicleCode: string; numberPlateEn: string; numberPlateAr: string; companyId: string }[];
};
const payments: Record<string, [string, string]> = { CASH: ["Cash", "نقد"], CARD: ["Card", "بطاقة"], TRANSFER: ["Transfer", "تحويل"] };
function formatFixedSar(value: string) {
  const num = Number(value);
  return `${Number.isFinite(num) ? num.toFixed(2) : value} SAR`;
}
function today() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
async function errorCode(response: Response) { const result = await response.json() as { error?: string }; return result.error ?? `HTTP_${response.status}`; }

function AddCategory({ onClose, onCreated }: { onClose: () => void; onCreated: (category: Category) => void }) {
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [accounts, setAccounts] = useState<Account[]>([]), [nameEn, setNameEn] = useState(""), [nameAr, setNameAr] = useState(""), [account, setAccount] = useState("");
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/lookups/chart-of-accounts", { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(await errorCode(response));
      setAccounts((await response.json() as Account[]).filter((item) => item.isActive));
    }).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error(cause); setError("load"); } });
    return () => controller.abort();
  }, []);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await fetch("/api/lookups/expense-categories", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ nameEn, nameAr, coaAccountId: account, isActive: true }) });
      if (!response.ok) throw new Error(await errorCode(response));
      onCreated(await response.json() as Category);
    } catch (cause) { console.error(cause); setError("save"); } finally { setBusy(false); }
  }
  return createPortal(<div role="dialog" aria-modal="true" aria-label={t("Add category", "إضافة تصنيف")} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
    <form onSubmit={submit} className="w-full max-w-lg space-y-3 rounded-xl border border-border bg-surface p-5">
      <h2 className="text-lg font-bold">{t("Add category", "إضافة تصنيف")}</h2>
      {error && <p role="alert" className="text-status-danger">{t("Could not save category.", "تعذر حفظ التصنيف.")}</p>}
      <label>{t("English name", "الاسم بالإنجليزية")}<input className={inputClass} required maxLength={120} value={nameEn} onChange={(e) => setNameEn(e.target.value)} /></label>
      <label>{t("Arabic name", "الاسم بالعربية")}<input className={inputClass} required maxLength={120} value={nameAr} onChange={(e) => setNameAr(e.target.value)} /></label>
      <label>{t("Account", "الحساب")}<select className={inputClass} required value={account} onChange={(e) => setAccount(e.target.value)}><option value="">{t("Select", "اختر")}</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.accountCode} — {ar ? a.nameAr : a.nameEn}</option>)}</select></label>
      <div className="flex gap-2"><button className={buttonClass} disabled={busy}>{t("Save", "حفظ")}</button><button type="button" className={buttonClass} onClick={onClose}>{t("Cancel", "إلغاء")}</button></div>
    </form></div>, document.body);
}

function ExpenseForm({ options, references, setCategories, initial, defaultShop, manager, onSaved, onCancel }: {
  options: Options; references: References; setCategories: (categories: Category[]) => void; initial?: Expense; defaultShop?: string; manager: boolean; onSaved: () => void; onCancel?: () => void;
}) {
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [shopId, setShopId] = useState(initial ? initial.shopId ?? "" : defaultShop ?? (manager ? options.shops.find((s) => s.status === "ACTIVE")?.id ?? "" : ""));
  const [companyId, setCompanyId] = useState(initial?.companyId ?? ""), [categoryId, setCategoryId] = useState(initial?.categoryId ?? "");
  const [empId, setEmpId] = useState(initial?.empId ?? ""), [vehicleId, setVehicleId] = useState(initial?.vehicleId ?? "");
  const [date, setDate] = useState(initial?.expenseDate.slice(0, 10) ?? today), [amount, setAmount] = useState(initial?.totalAmount ?? "");
  const [basis, setBasis] = useState<"NET" | "GROSS">("GROSS"), [taxable, setTaxable] = useState(initial ? Number(initial.vatAmount) > 0 : false);
  const [paymentMethod, setPayment] = useState(initial?.paymentMethod ?? "CASH"), [refNo, setRef] = useState(initial?.refNo ?? "");
  const [paidBy, setPaidBy] = useState(initial?.paidBy ?? ""), [remarks, setRemarks] = useState(initial?.remarks ?? "");
  const [file, setFile] = useState<File | null>(null), [savedId, setSavedId] = useState(""), [adding, setAdding] = useState(false);
  const [error, setError] = useState(""), [saving, setSaving] = useState(false);
  let totals: ReturnType<typeof calculateExpense> | null = null;
  try { totals = calculateExpense(amount, basis, taxable); } catch { /* An incomplete amount has no preview. */ }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    try {
      let id = savedId;
      if (!id) {
        const response = await fetch(initial ? `/api/expenses/${initial.id}` : "/api/expenses", { method: initial ? "PATCH" : "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ shopId, companyId: manager ? "" : companyId, categoryId, expenseDate: date, amount, basis, taxable, paymentMethod, refNo, paidBy, remarks,
            ...(manager ? {} : { empId, vehicleId }) }) });
        if (!response.ok) throw new Error(await errorCode(response));
        id = ((await response.json()) as Row).id; setSavedId(id);
      }
      if (file) {
        const data = new FormData(); data.set("expenseId", id); data.set("file", file);
        const response = await fetch("/api/expenses/upload", { method: "POST", body: data });
        if (!response.ok) throw new Error(`UPLOAD:${await errorCode(response)}`);
      }
      onSaved();
    } catch (cause) { console.error("Could not save expense:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
    finally { setSaving(false); }
  }
  return <form onSubmit={submit} className="mb-5 space-y-4 rounded-xl border border-border bg-surface p-5">
    <h2 className="text-xl font-semibold">{initial ? t("Edit expense", "تعديل المصروف") : t("Add expense", "إضافة مصروف")}</h2>
    {error && <p role="alert" className="text-status-danger">{error.startsWith("UPLOAD:") ? t("Expense saved; receipt failed. Retry upload.", "تم حفظ المصروف، لكن تعذر رفع الإيصال. أعد المحاولة.") : t("Could not save the expense. Check the details.", "تعذر حفظ المصروف. تحقق من البيانات.")}</p>}
    <fieldset disabled={saving || !!savedId} className="grid gap-4 rounded-xl border border-border bg-background p-4 sm:grid-cols-2">
      {!manager && <label>{t("VAT company", "الشركة الضريبية")}<select className={inputClass} required value={companyId} onChange={(e) => { setCompanyId(e.target.value); setShopId(""); setEmpId(""); setVehicleId(""); }}>
        <option value="">{t("Select", "اختر")}</option>{options.companies.map((c) => <option key={c.id} value={c.id}>{ar ? c.nameAr : c.nameEn}</option>)}</select></label>}
      <label>{t("Shop", "الفرع")}<select className={inputClass} required={manager} value={shopId} onChange={(e) => setShopId(e.target.value)}>
        <option value="">{manager ? t("Select shop", "اختر الفرع") : t("Company overhead", "مصروف الشركة")}</option>
        {options.shops.filter((s) => s.status === "ACTIVE" && (manager || s.companyId === companyId)).map((s) => <option key={s.id} value={s.id}>{s.shopCode} — {ar ? s.nameAr : s.nameEn}</option>)}</select></label>
      <div><label htmlFor="expense-category">{t("Category", "التصنيف")}</label><div className="flex items-end gap-2"><select id="expense-category" className={inputClass} required value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
        <option value="">{t("Select", "اختر")}</option>{options.categories.map((c) => <option key={c.id} value={c.id}>{ar ? c.nameAr : c.nameEn}</option>)}</select>
        {!manager && <button type="button" className={`${buttonClass} shrink-0`} onClick={() => setAdding(true)}>+ {t("Add", "إضافة")}</button>}</div></div>
      {!manager && <><label>{t("Employee", "الموظف")}<select className={inputClass} value={empId} onChange={(e) => setEmpId(e.target.value)}>
        <option value="">{t("None", "بدون")}</option>
        {empId && !references.employees.some((employee) => employee.id === empId) && <option value={empId}>{t("Unavailable employee", "الموظف غير متاح")}</option>}
        {references.employees.filter((employee) => employee.shop.companyId === companyId || employee.id === empId).map((employee) =>
          <option key={employee.id} value={employee.id}>{employee.empCode} — {ar ? employee.nameAr : employee.nameEn}</option>)}</select></label>
      <label>{t("Vehicle", "المركبة")}<select className={inputClass} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
        <option value="">{t("None", "بدون")}</option>
        {vehicleId && !references.vehicles.some((vehicle) => vehicle.id === vehicleId) && <option value={vehicleId}>{t("Unavailable vehicle", "المركبة غير متاحة")}</option>}
        {references.vehicles.filter((vehicle) => vehicle.companyId === companyId || vehicle.id === vehicleId).map((vehicle) =>
          <option key={vehicle.id} value={vehicle.id}>{vehicle.vehicleCode} — {ar ? vehicle.numberPlateAr : vehicle.numberPlateEn}</option>)}</select></label></>}
      <label>{t("Expense date", "تاريخ المصروف")}<input type="date" className={inputClass} required value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label>{t("Amount basis", "أساس المبلغ")}<select className={inputClass} value={basis} onChange={(e) => setBasis(e.target.value === "NET" ? "NET" : "GROSS")}><option value="GROSS">{t("Total including VAT", "الإجمالي شامل الضريبة")}</option><option value="NET">{t("Before VAT", "قبل الضريبة")}</option></select></label>
      <label>{t("Amount (SAR)", "المبلغ (ر.س)")}<input className={inputClass} type="number" inputMode="decimal" min="0" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label>{t("VAT", "الضريبة")}<select className={inputClass} value={taxable ? "15" : "0"} onChange={(e) => setTaxable(e.target.value === "15")}><option value="0">0%</option><option value="15">15%</option></select></label>
      <label>{t("Payment method", "طريقة الدفع")}<select className={inputClass} value={paymentMethod} onChange={(e) => setPayment(e.target.value)}>{Object.entries(payments).map(([key, label]) => <option key={key} value={key}>{label[ar ? 1 : 0]}</option>)}</select></label>
      <label>{t("Reference", "المرجع")}<input className={inputClass} maxLength={80} value={refNo} onChange={(e) => setRef(e.target.value)} /></label>
      <label>{t("Paid by", "دفع بواسطة")}<input className={inputClass} maxLength={120} value={paidBy} onChange={(e) => setPaidBy(e.target.value)} /></label>
      <label className="sm:col-span-2">{t("Remarks", "ملاحظات")}<input className={inputClass} maxLength={2000} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
      {totals && <div className="grid gap-2 sm:col-span-2 sm:grid-cols-3"><p>{t("Before VAT", "قبل الضريبة")}: {totals.net}</p><p>{t("VAT", "الضريبة")}: {totals.tax}</p><p>{t("Total", "الإجمالي")}: {totals.gross} SAR</p></div>}
    </fieldset>
    {adding && <AddCategory onClose={() => setAdding(false)} onCreated={(category) => { setCategories([...options.categories, category]); setCategoryId(category.id); setAdding(false); }} />}
    <div className="max-w-56"><DocumentCard label={t("Receipt", "الإيصال")} allowPdf file={file} onChoose={setFile} onRemove={() => setFile(null)} /></div>
    <div className="flex gap-2"><button className={`${buttonClass} bg-brand-gold text-brand-navy`} disabled={saving || (!savedId && !totals)}>{saving ? t("Saving...", "جارٍ الحفظ...") : savedId ? t("Retry upload", "إعادة رفع الإيصال") : t("Save", "حفظ")}</button>
      {onCancel && <button type="button" className={buttonClass} onClick={onCancel}>{t("Cancel", "إلغاء")}</button>}</div>
  </form>;
}

export function ExpensesPage({ manager }: { manager: boolean }) {
  const { nameForSlot, lockedScope, scopeOptions } = useCompanyLabels();
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const { selectedShop } = useManagerDashboard();
  const isAdmin = useSessionUser()?.role === "FULL_ACCESS_ADMIN";
  const [options, setOptions] = useState<Options>({ shops: [], categories: [], companies: [] });
  const [references, setReferences] = useState<References | null>(null);
  const [rows, setRows] = useState<Row[]>([]), [summary, setSummary] = useState<{ count: number; net: string; tax: string; gross: string } | null>(null);
  const [scopeState, setScope] = useState("all"), [shopId, setShopId] = useState(""), [categoryId, setCategoryId] = useState(""), [from, setFrom] = useState(""), [to, setTo] = useState("");
  const scope = lockedScope ?? scopeState;
  const [status, setStatus] = useState(""), [paymentMethod, setPayment] = useState(""), [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Expense | "new" | null>(manager ? "new" : null), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/expenses/options", { signal: controller.signal }).then(async (r) => { if (!r.ok) throw new Error(await errorCode(r)); return r.json() as Promise<Options>; })
      .then(setOptions).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error(cause); setError("load"); } });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (manager) return;
    const controller = new AbortController();
    fetch("/api/expenses/references", { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(await errorCode(response));
      setReferences(await response.json() as References);
    }).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error(cause); setError("load"); } });
    return () => controller.abort();
  }, [manager]);
  useEffect(() => {
    const controller = new AbortController(), q = manager ? new URLSearchParams({ recent: "1" }) : new URLSearchParams({ scope, shopId, categoryId, from, to, status, paymentMethod, search });
    fetch(`/api/expenses?${q}`, { signal: controller.signal, cache: "no-store" }).then(async (r) => { if (!r.ok) throw new Error(await errorCode(r)); return r.json() as Promise<{ rows: Row[]; summary: typeof summary }>; })
      .then((data) => { setRows(data.rows); setSummary(data.summary); }).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error(cause); setError("load"); } });
    return () => controller.abort();
  }, [manager, scope, shopId, categoryId, from, to, status, paymentMethod, search, revision]);
  async function action(row: Row, action: "LOCK" | "DELETE") {
    if (!window.confirm(action === "LOCK" ? t("Lock this expense?", "هل تريد إقفال المصروف؟") : t("Delete this expense?", "هل تريد حذف المصروف؟"))) return;
    try {
      const response = await fetch(`/api/expenses/${row.id}`, action === "LOCK" ? { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) } : { method: "DELETE" });
      if (!response.ok) throw new Error(await errorCode(response)); setRevision((n) => n + 1);
    } catch (cause) { console.error(cause); setError("action"); }
  }
  const columns = [{ key: "code", header: t("Expense ID", "رقم المصروف") }, { key: "date", header: t("Date", "التاريخ") },
    { key: "shop", header: t("Shop / overhead", "الفرع / الشركة") }, { key: "category", header: t("Category", "التصنيف") },
    { key: "net", header: t("Before VAT", "قبل الضريبة") }, { key: "tax", header: t("VAT", "الضريبة") }, { key: "gross", header: t("Total", "الإجمالي") }, { key: "status", header: t("Status", "الحالة") }];
  const data = rows.map((r) => ({ code: r.expenseCode, date: r.expenseDate.slice(0, 10), shop: r.shop ? (ar ? r.shop.nameAr : r.shop.nameEn) : t("Company overhead", "مصروف الشركة"),
    category: ar ? r.category.nameAr : r.category.nameEn, net: r.amountExclVat, tax: r.vatAmount, gross: r.totalAmount, status: r.isLocked ? t("Locked", "مقفل") : t("Open", "مفتوح") }));
  const table = <table className="w-full text-start text-sm"><thead><tr>{columns.map((c) => <th key={c.key} data-print-numeric={["net", "tax", "gross"].includes(c.key) ? "" : undefined} data-print-code={["date", "code"].includes(c.key) ? "" : undefined} className="border-b border-border p-2 text-start">{c.header}</th>)}{!manager && <th className="border-b border-border p-2 text-start print:hidden">{t("Actions", "الإجراءات")}</th>}</tr></thead><tbody>
    {rows.map((row, i) => <tr key={row.id}>{columns.map((c) => <td key={c.key} data-print-numeric={["net", "tax", "gross"].includes(c.key) ? "" : undefined} data-print-code={["date", "code"].includes(c.key) ? "" : undefined} className="border-b border-border p-2">{data[i][c.key as keyof typeof data[number]]}</td>)}
      {!manager && <td className="border-b border-border p-2 print:hidden"><div className="flex gap-2"><Link className="underline" href={`/expenses/${row.id}`}>{t("Open", "فتح")}</Link>
        {"company" in row && !row.isLocked && <><button type="button" className="underline" onClick={() => setEditing(row)}>{t("Edit", "تعديل")}</button><button type="button" className="underline" onClick={() => void action(row, "LOCK")}>{t("Lock", "إقفال")}</button>{isAdmin && <button type="button" className="underline" onClick={() => void action(row, "DELETE")}>{t("Delete", "حذف")}</button>}</>}</div></td>}</tr>)}</tbody>
    {!manager && summary && <tfoot className="hidden print:table-footer-group"><tr>{columns.map((c) => <td key={c.key} data-print-numeric={["net", "tax", "gross"].includes(c.key) ? "" : undefined} className="border-t p-2 font-bold">{c.key === "code" ? t("Total", "الإجمالي") : c.key === "net" ? summary.net : c.key === "tax" ? summary.tax : c.key === "gross" ? summary.gross : ""}</td>)}<td className="print:hidden" /></tr></tfoot>}</table>;
  return <section><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">{manager ? t("Shop expenses", "مصروفات المحل") : t("Expenses", "المصروفات")}</h1>
    {!manager && <div className="flex flex-wrap gap-2"><button type="button" className={primaryButtonClass} onClick={() => setEditing("new")}>{t("Add expense", "إضافة مصروف")}</button><button type="button" className={buttonClass} onClick={() => exportToPdf()}>{t("Print A4", "طباعة A4")}</button>
      <button type="button" className={buttonClass} onClick={() => void exportToXlsx({ columns, rows: data, fileName: "expenses", sheetName: "Expenses" }).catch((cause) => { console.error(cause); setError("export"); })}>{t("Export Excel", "تصدير Excel")}</button></div>}</div>
    {error && <p role="alert" className="text-status-danger">{t("Could not complete the request.", "تعذر إكمال العملية.")}</p>}
    {editing && (manager ? options.shops.length > 0 : references !== null) && <ExpenseForm key={editing === "new" ? `new-${manager ? selectedShop?.id : ""}-${revision}` : editing.id} options={options} references={references ?? { employees: [], vehicles: [] }} setCategories={(categories) => setOptions((current) => ({ ...current, categories }))} manager={manager}
      initial={editing === "new" ? undefined : editing} defaultShop={manager ? selectedShop?.id : undefined} onSaved={() => { setEditing(manager ? "new" : null); setRevision((n) => n + 1); }} onCancel={manager ? undefined : () => setEditing(null)} />}
    {!manager && <><div className="mb-4 flex gap-2 rounded bg-brand-navy p-2">{scopeOptions.map((item) => <button key={item} type="button" title={item === "all" ? t("All", "الكل") : nameForSlot(item === "slot1" ? 1 : 2)} onClick={() => { setScope(item); setShopId(""); }} className={`max-w-56 truncate rounded px-3 py-2 font-semibold ${scope === item ? "bg-brand-gold text-brand-navy" : "text-white"}`}>{item === "all" ? t("All", "الكل") : nameForSlot(item === "slot1" ? 1 : 2)}</button>)}</div>
      {summary && <div className="mb-4 grid gap-2 sm:grid-cols-4">{[[t("Expenses", "المصروفات"), String(summary.count)], [t("Before VAT", "قبل الضريبة"), formatFixedSar(summary.net)], [t("Input VAT", "ضريبة المدخلات"), formatFixedSar(summary.tax)], [t("Total", "الإجمالي"), formatFixedSar(summary.gross)]].map(([label, amount]) => <div key={label} className="rounded border border-border bg-surface p-3">{label}<p className="font-bold tabular-nums">{amount}</p></div>)}</div>}</>}
    {!manager && <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <label>{t("Shop", "الفرع")}<select className={inputClass} value={shopId} onChange={(e) => setShopId(e.target.value)}><option value="">{t("All", "الكل")}</option>{!manager && <option value="overhead">{t("Company overhead", "مصروف الشركة")}</option>}{options.shops.filter((s) => scope === "all" || s.company?.companySlot === (scope === "slot1" ? 1 : 2)).map((s) => <option key={s.id} value={s.id}>{s.shopCode} — {ar ? s.nameAr : s.nameEn}</option>)}</select></label>
      <label>{t("Category", "التصنيف")}<select className={inputClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}><option value="">{t("All", "الكل")}</option>{options.categories.map((c) => <option key={c.id} value={c.id}>{ar ? c.nameAr : c.nameEn}</option>)}</select></label>
      <label>{t("From", "من")}<input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} /></label><label>{t("To", "إلى")}<input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} /></label>
      <label>{t("Status", "الحالة")}<select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("All", "الكل")}</option><option value="OPEN">{t("Open", "مفتوح")}</option><option value="LOCKED">{t("Locked", "مقفل")}</option></select></label>
      <label>{t("Payment method", "طريقة الدفع")}<select className={inputClass} value={paymentMethod} onChange={(e) => setPayment(e.target.value)}><option value="">{t("All", "الكل")}</option>{Object.entries(payments).map(([key, labels]) => <option key={key} value={key}>{labels[ar ? 1 : 0]}</option>)}</select></label>
      <label>{t("Search", "بحث")}<input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
    </div>}
    {manager ? <section aria-labelledby="recent-expenses" className="rounded-xl border border-border bg-surface p-4">
      <h2 id="recent-expenses" className="mb-3 text-lg font-semibold">{t("Recent Expenses", "أحدث المصروفات")}</h2>
      {rows.length ? <ul className="divide-y divide-border">{rows.map((row) => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
        <div><p className="font-semibold">{row.expenseCode} · {ar ? row.category.nameAr : row.category.nameEn}</p><p className="text-sm text-muted">{row.shop ? (ar ? row.shop.nameAr : row.shop.nameEn) : ""}</p></div>
        <div className="text-end"><p className="font-semibold">{row.totalAmount} SAR</p><p className="text-sm text-muted">{row.expenseDate.slice(0, 10)}</p></div>
      </li>)}</ul> : <p>{t("No expenses found.", "لا توجد مصروفات.")}</p>}
    </section> : <div className="overflow-x-auto rounded border border-border bg-surface p-3">{table}{!rows.length && <p>{t("No expenses found.", "لا توجد مصروفات.")}</p>}</div>}
    {!manager && <div className="print-only"><PrintLayout title={t("Expenses", "المصروفات")} company={options.companies.find((c) => scope !== "all" && c.companySlot === (scope === "slot1" ? 1 : 2))} consolidated={scope === "all"}
      subtitle={[scope === "all" ? t("All companies", "كل الشركات") : nameForSlot(scope === "slot1" ? 1 : 2), options.shops.find((s) => s.id === shopId)?.shopCode, from, to].filter(Boolean).join(" · ")}>{scope === "all" && <p>{t("All / Consolidated", "الكل / موحد")}</p>}
      {summary && <div data-print-summary className="mb-4 flex flex-wrap gap-4">{[[t("Expenses", "المصروفات"), String(summary.count)], [t("Before VAT", "قبل الضريبة"), summary.net], [t("Input VAT", "ضريبة المدخلات"), summary.tax], [t("Total", "الإجمالي"), summary.gross]].map(([label, amount]) => <span key={label}>{label}: {amount}</span>)}</div>}{table}</PrintLayout></div>}
  </section>;
}
