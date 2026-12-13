"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass, responseError, type Company } from "@/components/company-shared";
import type { SalesChannelRecord } from "@/lib/sales-channels";
import type { JsonSafe } from "@/lib/serialize";

type Channel = JsonSafe<SalesChannelRecord>;
export const channelTypeLabels = {
  OWN_COD: ["Own delivery COD", "توصيل ذاتي - دفع عند الاستلام"],
  DELIVERY_APP: ["Delivery app", "تطبيق توصيل"],
  CORPORATE_CREDIT: ["Corporate credit", "ائتمان الشركات"],
} as const;

export function SalesChannelsPage() {
  const { language } = useLanguage(), ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [rows, setRows] = useState<Channel[]>([]), [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState(""), [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<Channel | "new" | null>(null), [saving, setSaving] = useState(false);
  const [error, setError] = useState(""), [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ companyId: "", nameEn: "", nameAr: "", channelType: "OWN_COD",
    commissionPercent: "0", settlementDays: 0, isActive: true });
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([fetch("/api/sales-channels", { signal: controller.signal, cache: "no-store" }),
      fetch("/api/companies", { signal: controller.signal, cache: "no-store" })]).then(async (responses) => {
      for (const response of responses) if (!response.ok) throw new Error(await responseError(response));
      return Promise.all([responses[0].json() as Promise<Channel[]>, responses[1].json() as Promise<Company[]>]);
    }).then(([channels, organizations]) => { if (!controller.signal.aborted) { setRows(channels); setCompanies(organizations); setLoading(false); } })
      .catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load channels:", cause); setError("LOAD_FAILED"); setLoading(false); } });
    return () => controller.abort();
  }, [revision]);
  function edit(row?: Channel) {
    setError(""); setEditing(row ?? "new");
    setForm(row ? { companyId: row.companyId, nameEn: row.nameEn, nameAr: row.nameAr, channelType: row.channelType,
      commissionPercent: row.commissionPercent, settlementDays: row.settlementDays, isActive: row.isActive }
      : { companyId: companyId || companies[0]?.id || "", nameEn: "", nameAr: "", channelType: "OWN_COD", commissionPercent: "0", settlementDays: 0, isActive: true });
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    try {
      const response = await fetch(`/api/sales-channels${editing && editing !== "new" ? `/${editing.id}` : ""}`, {
        method: editing === "new" ? "POST" : "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setEditing(null); setRevision((v) => v + 1);
    } catch (cause) { console.error("Could not save channel:", cause); setError(cause instanceof Error ? cause.message : "SAVE_FAILED"); }
    finally { setSaving(false); }
  }
  const message = error === "CHANNEL_TYPE_IN_USE" ? t("This channel has sales. Keep its type and deactivate it if needed.", "لهذه القناة مبيعات. أبق نوعها وعطّلها عند الحاجة.")
    : error === "DUPLICATE_CHANNEL" ? t("A channel with this name already exists for the company.", "توجد قناة بهذا الاسم للشركة.")
    : t("Could not complete the request. Check the fields and try again.", "تعذر إكمال الطلب. راجع الحقول وحاول مجددًا.");
  return <section className="space-y-4">
    <div className="flex flex-wrap justify-between gap-3"><h2 className="text-xl font-bold">{t("Sales Channels", "قنوات المبيعات")}</h2>
      <button className={buttonClass} onClick={() => edit()}>{t("Add channel", "إضافة قناة")}</button></div>
    {error && <p role="alert" className="text-status-danger">{message}</p>}
    <label className="block max-w-sm">{t("Company", "الشركة")}<select className={inputClass} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
      <option value="">{t("All", "الكل")}</option>{companies.map((c) => <option key={c.id} value={c.id}>{ar ? c.nameAr : c.nameEn}</option>)}</select></label>
    {editing && <form onSubmit={save} className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2">
        <label>{t("Company", "الشركة")}<select required disabled={editing !== "new"} className={inputClass} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>
          <option value="">{t("Select", "اختر")}</option>{companies.map((c) => <option key={c.id} value={c.id}>{ar ? c.nameAr : c.nameEn}</option>)}</select></label>
        <label>{t("Channel type", "نوع القناة")}<select className={inputClass} value={form.channelType} onChange={(e) => setForm({ ...form, channelType: e.target.value })}>
          {Object.entries(channelTypeLabels).map(([key, label]) => <option key={key} value={key}>{label[ar ? 1 : 0]}</option>)}</select></label>
        <label>{t("English name", "الاسم بالإنجليزية")}<input required maxLength={150} className={inputClass} dir="ltr" value={form.nameEn} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} /></label>
        <label>{t("Arabic name", "الاسم بالعربية")}<input required maxLength={150} className={inputClass} dir="rtl" value={form.nameAr} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} /></label>
        <label>{t("Commission %", "العمولة %")}<input required type="number" inputMode="decimal" min="0" max="100" step="0.01" className={`${inputClass} tabular-nums`} value={form.commissionPercent} onChange={(e) => setForm({ ...form, commissionPercent: e.target.value })} /></label>
        <label>{t("Expected settlement days", "أيام التسوية المتوقعة")}<input required type="number" min="0" max="365" step="1" className={inputClass} value={form.settlementDays} onChange={(e) => setForm({ ...form, settlementDays: Number(e.target.value) })} /></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />{t("Active", "نشط")}</label>
      </fieldset>
      <div className="flex gap-2"><button disabled={saving} className={buttonClass}>{t("Save", "حفظ")}</button>
        <button type="button" disabled={saving} className={buttonClass} onClick={() => setEditing(null)}>{t("Close", "إغلاق")}</button></div>
    </form>}
    <div className="overflow-x-auto rounded-xl border border-border bg-surface"><table className="w-full text-start text-sm">
      <thead><tr>{[t("Company", "الشركة"), t("Channel", "القناة"), t("Type", "النوع"), t("Commission %", "العمولة %"), t("Settlement days", "أيام التسوية"), t("Status", "الحالة"), ""].map((label) => <th key={label} className="p-3 text-start">{label}</th>)}</tr></thead>
      <tbody>{rows.filter((row) => !companyId || row.companyId === companyId).map((row) => <tr key={row.id} className="border-t border-border">
        <td className="p-3">{ar ? row.company.nameAr : row.company.nameEn}</td><td className="p-3">{ar ? row.nameAr : row.nameEn}</td>
        <td className="p-3">{channelTypeLabels[row.channelType][ar ? 1 : 0]}</td><td className="p-3 tabular-nums">{row.commissionPercent}%</td><td className="p-3 tabular-nums">{row.settlementDays}</td>
        <td className="p-3">{row.isActive ? t("Active", "نشط") : t("Inactive", "غير نشط")}</td><td className="p-3"><button className="underline" onClick={() => edit(row)}>{t("Edit", "تعديل")}</button></td>
      </tr>)}</tbody></table></div>
    {loading && <p role="status">{t("Loading...", "جارٍ التحميل...")}</p>}
  </section>;
}
