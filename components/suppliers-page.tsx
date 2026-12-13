"use client";

import { useEffect, useState } from "react";
import { useLanguage, useSessionUser } from "@/components/app-shell";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { digitsOnly, isSaudiMobile, pasteDigits } from "@/lib/input-format";

export type Supplier = { id: string; nameEn: string; nameAr: string | null; vatTrn: string; phone?: string | null; email?: string | null; address?: string | null; creditDays?: number; status?: string };

export function SupplierForm({ initial, onSaved, onCancel }: { initial?: Supplier; onSaved: (supplier: Supplier) => void; onCancel: () => void }) {
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [values, setValues] = useState({ nameEn: initial?.nameEn ?? "", nameAr: initial?.nameAr ?? "", vatTrn: initial?.vatTrn ?? "",
    phone: initial?.phone ?? "", email: initial?.email ?? "", address: initial?.address ?? "", creditDays: initial?.creditDays ?? 0, status: initial?.status ?? "ACTIVE" });
  const [error, setError] = useState(""), [saving, setSaving] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); event.stopPropagation(); setSaving(true); setError("");
    if (values.phone && !isSaudiMobile(values.phone)) { setError("INVALID_PHONE"); setSaving(false); return; }
    try {
      const response = await fetch(initial ? `/api/suppliers/${initial.id}` : "/api/suppliers", { method: initial ? "PATCH" : "POST",
        headers: { "content-type": "application/json" }, body: JSON.stringify(values) });
      if (!response.ok) { const result = await response.json() as { error?: string }; throw new Error(result.error ?? "SERVER_ERROR"); }
      onSaved(await response.json() as Supplier);
    } catch (cause) { console.error("Could not save supplier:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
    finally { setSaving(false); }
  }
  const fields = [
    ["nameEn", t("English name", "الاسم بالإنجليزية"), true], ["nameAr", t("Arabic name", "الاسم بالعربية"), false],
    ["vatTrn", t("VAT number", "الرقم الضريبي"), true], ["phone", t("Phone", "الهاتف"), false],
    ["email", t("Email", "البريد الإلكتروني"), false], ["address", t("Address", "العنوان"), false],
  ] as const;
  return <form onSubmit={submit} className="space-y-3 rounded-xl border border-border bg-surface p-4">
    <h2 className="text-lg font-bold">{initial ? t("Edit supplier", "تعديل المورد") : t("Add supplier", "إضافة مورد")}</h2>
    {error && <p role="alert" className="text-status-danger">{error === "DUPLICATE_VAT" ? t("VAT number already exists.", "الرقم الضريبي مستخدم بالفعل.") : error === "INVALID_PHONE" ? t("Enter a 10-digit mobile number.", "أدخل رقم جوال من ١٠ أرقام.") : t("Check the supplier details and try again.", "تحقق من بيانات المورد وحاول مجددًا.")}</p>}
    <div className="grid gap-3 sm:grid-cols-2">{fields.map(([key, label, required]) => <label key={key}>{label}
      <input className={inputClass} required={required} value={values[key]} pattern={key === "vatTrn" ? "[0-9]{15}" : key === "phone" ? "[0-9]*" : undefined}
        inputMode={key === "vatTrn" || key === "phone" ? "numeric" : undefined} maxLength={key === "vatTrn" ? 15 : key === "phone" ? 10 : undefined}
        type={key === "phone" ? "tel" : key === "email" ? "email" : "text"}
        onPaste={key === "vatTrn" || key === "phone" ? (event) => pasteDigits(event, key === "vatTrn" ? 15 : 10, (value) => setValues({ ...values, [key]: value })) : undefined}
        onChange={(e) => setValues({ ...values, [key]: key === "vatTrn" || key === "phone" ? digitsOnly(e.target.value, key === "vatTrn" ? 15 : 10) : e.target.value })} /></label>)}
      <label>{t("Credit days", "أيام الائتمان")}<input type="number" inputMode="numeric" min="0" max="3650" className={inputClass} value={values.creditDays} onChange={(e) => setValues({ ...values, creditDays: Number(e.target.value) })} /></label>
      <label>{t("Status", "الحالة")}<select className={inputClass} value={values.status} onChange={(e) => setValues({ ...values, status: e.target.value })}><option value="ACTIVE">{t("Active", "نشط")}</option><option value="INACTIVE">{t("Inactive", "غير نشط")}</option></select></label>
    </div><div className="flex gap-2"><button className={buttonClass} disabled={saving}>{t("Save", "حفظ")}</button><button type="button" className={buttonClass} onClick={onCancel}>{t("Cancel", "إلغاء")}</button></div>
  </form>;
}

export function SuppliersPage() {
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const isAdmin = useSessionUser()?.role === "FULL_ACCESS_ADMIN";
  const [rows, setRows] = useState<Supplier[]>([]), [editing, setEditing] = useState<Supplier | "new" | null>(null);
  const [search, setSearch] = useState(""), [status, setStatus] = useState(""), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/suppliers", { signal: controller.signal }).then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<Supplier[]>; })
      .then((data) => setRows(data)).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error(cause); setError("load"); } });
    return () => controller.abort();
  }, [revision]);
  const filtered = rows.filter((s) => (!status || s.status === status) && `${s.nameEn} ${s.nameAr ?? ""} ${s.vatTrn}`.toLowerCase().includes(search.toLowerCase()));
  const columns = [{ key: "nameEn", header: t("English name", "الاسم بالإنجليزية") }, { key: "nameAr", header: t("Arabic name", "الاسم بالعربية") },
    { key: "vatTrn", header: t("VAT number", "الرقم الضريبي") }, { key: "phone", header: t("Phone", "الهاتف") }, { key: "status", header: t("Status", "الحالة") }];
  const data = filtered.map((s) => ({ nameEn: s.nameEn, nameAr: s.nameAr ?? "", vatTrn: s.vatTrn, phone: s.phone ?? "", status: s.status === "ACTIVE" ? t("Active", "نشط") : t("Inactive", "غير نشط") }));
  const table = (actions: boolean) => <table className="w-full text-start text-sm"><thead><tr>{columns.map((c) => <th className="border-b border-border p-2 text-start" data-print-code={["vatTrn", "phone"].includes(c.key) ? "" : undefined} key={c.key}>{c.header}</th>)}
    {actions && <th className="border-b border-border p-2 text-start">{t("Actions", "الإجراءات")}</th>}</tr></thead><tbody>
    {data.map((row, i) => <tr key={filtered[i].id}>{columns.map((c) => <td className="border-b border-border p-2" data-print-code={["vatTrn", "phone"].includes(c.key) ? "" : undefined} key={c.key}>{row[c.key as keyof typeof row]}</td>)}
      {actions && <td className="border-b border-border p-2"><div className="flex gap-2"><button className="underline" onClick={() => setEditing(filtered[i])}>{t("Edit", "تعديل")}</button>{isAdmin && <button className="underline" onClick={() => void remove(filtered[i])}>{t("Delete", "حذف")}</button>}</div></td>}</tr>)}</tbody></table>;
  async function remove(s: Supplier) {
    if (!window.confirm(t("Delete this supplier?", "هل تريد حذف المورد؟"))) return;
    try { const r = await fetch(`/api/suppliers/${s.id}`, { method: "DELETE" }); if (!r.ok) throw new Error(`HTTP ${r.status}`); setRevision((n) => n + 1); }
    catch (cause) { console.error(cause); setError("delete"); }
  }
  return <section><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">{t("Suppliers", "الموردون")}</h1><div className="flex gap-2">
    <button className={buttonClass} onClick={() => setEditing("new")}>{t("Add supplier", "إضافة مورد")}</button><button className={buttonClass} onClick={() => exportToPdf()}>{t("Print A4", "طباعة A4")}</button>
    <button className={buttonClass} onClick={() => void exportToXlsx({ columns, rows: data, fileName: "suppliers", sheetName: "Suppliers" }).catch((cause) => { console.error(cause); setError("export"); })}>{t("Export Excel", "تصدير Excel")}</button></div></div>
    {error && <p role="alert" className="text-status-danger">{t("Could not complete the request.", "تعذر إكمال العملية.")}</p>}
    {editing && <SupplierForm key={editing === "new" ? "new" : editing.id} initial={editing === "new" ? undefined : editing} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); setRevision((n) => n + 1); }} />}
    <div className="my-4 grid gap-2 sm:grid-cols-2"><label>{t("Search", "بحث")}<input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      <label>{t("Status", "الحالة")}<select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("All", "الكل")}</option><option value="ACTIVE">{t("Active", "نشط")}</option><option value="INACTIVE">{t("Inactive", "غير نشط")}</option></select></label></div>
    <div className="overflow-x-auto rounded border border-border bg-surface p-3">{table(true)}</div>
    <div className="print-only"><PrintLayout title={t("Suppliers", "الموردون")}>{table(false)}</PrintLayout></div>
  </section>;
}
