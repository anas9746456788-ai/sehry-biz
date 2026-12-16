"use client";

import { useCompanyLabels } from "@/components/company-labels";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout, PrintSummary } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { digitsOnly } from "@/lib/input-format";

type Company = { id: string; companySlot: number; nameEn: string; nameAr: string; vatTrn: string; crNumber: string; logoUrl: string | null };
type Shop = { id: string; shopCode: string; nameEn: string; nameAr: string; companyId: string; settlementType: string; status: string };
type Bank = { id: string; nameEn: string; nameAr: string };
type Partner = { id: string; partnerCode: string; nameEn: string; nameAr: string; nationalIdNo: string | null; phone: string;
  email: string | null; address: string | null; bankId: string | null; bankIban: string | null; status: string; notes: string | null };
type LinkRecord = { id: string; shopId: string; settlementType: string; monthlyFixedAmount: string; isActive: boolean;
  shop: Omit<Shop, "id" | "status"> & { company: Company } };
type Row = { id: string; companyId: string; shopId: string; txnType: string; txnDate: string; txnMonth: string; amount: string; paymentMethod: string; refNo: string | null; remarks: string | null };
type ListData = { partners: Partner[]; companies: Company[]; shops: Shop[]; banks: Bank[] };
type DetailData = { partner: Partner; companies: Company[]; links: LinkRecord[]; rows: Row[]; shops: Pick<Shop, "id" | "shopCode" | "nameEn" | "nameAr">[];
  companyTotals: { companyId: string; payout: string; receipt: string }[]; totals: { payout: string; receipt: string }; trend: { month: string; amount: string }[] };
type Scope = "all" | "slot1" | "slot2";
const emptyPartner = { nameEn: "", nameAr: "", nationalIdNo: "", phone: "", email: "", address: "", bankId: "", bankIban: "", status: "ACTIVE", notes: "" };
const emptyLink = { shopId: "", settlementType: "FIXED_PAYOUT", monthlyFixedAmount: "", isActive: true };
function today() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
const dateOnly = (value: string) => value.slice(0, 10);
const emptyTransaction = () => ({ shopId: "", txnType: "FIXED_PAYOUT", txnDate: today(), txnMonth: today().slice(0, 7), amount: "", paymentMethod: "CASH", refNo: "", remarks: "" });

export function PartnersPage({ id }: { id?: string }) {
  const { nameForSlot, lockedScope, scopeOptions } = useCompanyLabels();
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [scopeState, setScope] = useState<Scope>("all"), [list, setList] = useState<ListData | null>(null), [detail, setDetail] = useState<DetailData | null>(null);
  const scope = lockedScope ?? scopeState;
  const [revision, setRevision] = useState(0), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Partner | "new" | null>(null), [partner, setPartner] = useState(emptyPartner);
  const [link, setLink] = useState(emptyLink), [entry, setEntry] = useState(emptyTransaction);
  const [search, setSearch] = useState(""), [status, setStatus] = useState(""), [from, setFrom] = useState(""), [to, setTo] = useState(""), [shopFilter, setShopFilter] = useState(""), [typeFilter, setTypeFilter] = useState("");
  const [loadedKey, setLoadedKey] = useState("");
  const queryKey = JSON.stringify([scope, id, revision, from, to, shopFilter, typeFilter]);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ scope });
    if (from) query.set("from", from); if (to) query.set("to", to); if (shopFilter) query.set("shopId", shopFilter); if (typeFilter) query.set("type", typeFilter);
    async function load() {
      try {
        const [l, d] = await Promise.all([
          fetch(`/api/partners?scope=${scope}`, { cache: "no-store", signal: controller.signal }),
          id ? fetch(`/api/partners/${id}?${query}`, { cache: "no-store", signal: controller.signal }) : null,
        ]);
        if (!l.ok || (d && !d.ok)) throw new Error("LOAD_FAILED");
        const listData = await l.json() as ListData, detailData = d ? await d.json() as DetailData : null;
        if (!controller.signal.aborted) { setList(listData); setDetail(detailData); setLoadedKey(queryKey); setError(""); }
      } catch (cause) {
        if (!controller.signal.aborted) { console.error("Could not load partners:", cause); setError("load"); }
      }
    }
    void load();
    return () => controller.abort();
  }, [scope, id, revision, from, to, shopFilter, typeFilter, queryKey]);

  const save = useCallback(async (url: string, method: string, value: unknown) => {
    setBusy(true); setError("");
    try {
      const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
      if (!response.ok) { const result = await response.json() as { error?: string }; throw new Error(result.error ?? "SERVER_ERROR"); }
      setRevision((n) => n + 1);
      return true;
    } catch (cause) { console.error("Could not save partner information:", cause); setError("save"); return false; }
    finally { setBusy(false); }
  }, []);

  function edit(value: Partner | "new") {
    setEditing(value);
    setPartner(value === "new" ? emptyPartner : { nameEn: value.nameEn, nameAr: value.nameAr, nationalIdNo: value.nationalIdNo ?? "", phone: value.phone,
      email: value.email ?? "", address: value.address ?? "", bankId: value.bankId ?? "", bankIban: value.bankIban ?? "", status: value.status, notes: value.notes ?? "" });
  }
  async function submitPartner(event: React.FormEvent) {
    event.preventDefault();
    if (await save(editing === "new" ? "/api/partners" : `/api/partners/${(editing as Partner).id}`, editing === "new" ? "POST" : "PATCH", partner)) setEditing(null);
  }
  async function submitLink(event: React.FormEvent) {
    event.preventDefault();
    if (await save(`/api/partners/${id}/links`, "POST", { ...link, monthlyFixedAmount: link.settlementType === "VARIABLE_ASSET_RECEIPT" ? "0" : link.monthlyFixedAmount })) setLink(emptyLink);
  }
  async function submitEntry(event: React.FormEvent) {
    event.preventDefault();
    if (!window.confirm(t("Record this transaction? Posted entries cannot be edited or deleted.", "تسجيل هذه العملية؟ لا يمكن تعديل أو حذف العمليات المسجلة."))) return;
    if (await save(`/api/partners/${id}/transactions`, "POST", entry)) setEntry(emptyTransaction());
  }
  const filtered = list?.partners.filter((p) => (!status || p.status === status) && `${p.partnerCode} ${p.nameEn} ${p.nameAr} ${p.phone}`.toLowerCase().includes(search.toLowerCase())) ?? [];
  const typeLabel = (type: string) => type === "FIXED_PAYOUT" ? t("Fixed payout", "دفعة ثابتة") : t("Asset receipt", "مقبوض الأصل");
  const statusLabel = (active: boolean) => active ? t("Active", "نشط") : t("Inactive", "غير نشط");
  const shopName = (shop: { shopCode: string; nameEn: string; nameAr: string }) => `${shop.shopCode} — ${ar ? shop.nameAr : shop.nameEn}`;
  const columns = [
    { key: "date", header: t("Date", "التاريخ") }, { key: "month", header: t("Month", "الشهر") }, { key: "shop", header: t("Shop", "الفرع") },
    { key: "type", header: t("Type", "النوع") }, { key: "amount", header: t("Amount (SAR)", "المبلغ (ر.س)") },
    { key: "payment", header: t("Payment", "الدفع") }, { key: "reference", header: t("Reference", "المرجع") }, { key: "remarks", header: t("Remarks", "ملاحظات") },
  ];
  const paymentLabel = (method: string) => method === "CASH" ? t("Cash", "نقدًا") : method === "CARD" ? t("Card", "بطاقة") : t("Transfer", "تحويل");
  const rowData = (rows: Row[]) => rows.map((row) => {
    const shop = detail?.shops.find((s) => s.id === row.shopId);
    return { date: dateOnly(row.txnDate), month: row.txnMonth.slice(0, 7), shop: shop ? shopName(shop) : row.shopId,
      type: typeLabel(row.txnType), amount: row.amount, payment: paymentLabel(row.paymentMethod), reference: row.refNo ?? "", remarks: row.remarks ?? "" };
  });
  const table = (rows: Row[], companyId?: string) => <table className="w-full text-start text-sm"><thead><tr>{columns.map((column) =>
    <th key={column.key} data-print-numeric={column.key === "amount" ? "" : undefined} data-print-code={["date", "month", "reference"].includes(column.key) ? "" : undefined} className="border-b border-border p-2 text-start">{column.header}</th>)}</tr></thead><tbody>
    {rowData(rows).map((row, i) => <tr key={rows[i].id}>{columns.map((column) => <td key={column.key} data-print-numeric={column.key === "amount" ? "" : undefined} data-print-code={["date", "month", "reference"].includes(column.key) ? "" : undefined} className="border-b border-border p-2">{row[column.key as keyof typeof row]}</td>)}</tr>)}
  </tbody>{companyId && detail && <tfoot>{[
    { label: t("Fixed payouts", "الدفعات الثابتة"), amount: detail.companyTotals.find((v) => v.companyId === companyId)?.payout ?? "—" },
    { label: t("Asset receipts", "مقبوضات الأصول"), amount: detail.companyTotals.find((v) => v.companyId === companyId)?.receipt ?? "—" },
  ].map((total) => <tr key={total.label}>{columns.map((column) => <td key={column.key} data-print-numeric={column.key === "amount" ? "" : undefined} className="border-t p-2 font-bold">{column.key === "type" ? total.label : column.key === "amount" ? total.amount : ""}</td>)}</tr>)}</tfoot>}</table>;
  async function excel() {
    if (!detail) return;
    try { await exportToXlsx({ columns, rows: rowData(detail.rows), fileName: `${detail.partner.partnerCode}-statement`, sheetName: "Statement" }); }
    catch (cause) { console.error("Could not export statement:", cause); setError("export"); }
  }
  const listColumns = [{ key: "code", header: t("Code", "الرمز") }, { key: "nameEn", header: t("English name", "الاسم بالإنجليزية") },
    { key: "nameAr", header: t("Arabic name", "الاسم بالعربية") }, { key: "phone", header: t("Mobile", "الجوال") }, { key: "status", header: t("Status", "الحالة") }];
  const listRows = filtered.map((p) => ({ code: p.partnerCode, nameEn: p.nameEn, nameAr: p.nameAr, phone: p.phone, status: statusLabel(p.status === "ACTIVE") }));
  async function exportList() {
    try { await exportToXlsx({ columns: listColumns, rows: listRows, fileName: "partners", sheetName: "Partners" }); }
    catch (cause) { console.error("Could not export partners:", cause); setError("export"); }
  }
  function print() { try { exportToPdf(); } catch (cause) { console.error("Could not print statement:", cause); setError("export"); } }
  const selectedCompany = scope === "all" ? undefined : list?.companies.find((c) => c.companySlot === (scope === "slot1" ? 1 : 2));
  const eligibleShops = list?.shops.filter((s) => s.status === "ACTIVE" && (s.settlementType === "PARTNER_FIXED_PAYOUT" || s.settlementType === "VARIABLE_ASSET_RECEIPT")) ?? [];

  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{id ? t("Partner statement", "كشف الشريك") : t("Partners", "الشركاء")}</h1>
      <div className="flex flex-wrap gap-2">{id ? <><Link href="/partners" className={buttonClass}>{t("Partners", "الشركاء")}</Link>
        <button type="button" className={buttonClass} onClick={print} disabled={!detail || loadedKey !== queryKey}>{t("Print A4", "طباعة A4")}</button>
        <button type="button" className={buttonClass} onClick={() => void excel()} disabled={!detail || loadedKey !== queryKey}>{t("Export Excel", "تصدير Excel")}</button></>
        : <><button type="button" className={buttonClass} onClick={() => edit("new")}>{t("Add partner", "إضافة شريك")}</button>
          <button type="button" className={buttonClass} onClick={print} disabled={!list || loadedKey !== queryKey}>{t("Print A4", "طباعة A4")}</button>
          <button type="button" className={buttonClass} onClick={() => void exportList()} disabled={!list || loadedKey !== queryKey}>{t("Export Excel", "تصدير Excel")}</button></>}</div></div>
    <div role="group" aria-label={t("VAT company scope", "نطاق الشركة الضريبية")} className="flex flex-wrap gap-2 rounded-xl border border-brand-gold/40 bg-brand-navy p-2">
      {scopeOptions.map((value) => <button key={value} type="button" aria-pressed={scope === value} title={value === "all" ? t("All", "الكل") : nameForSlot(value === "slot1" ? 1 : 2)}
        onClick={() => { setScope(value); setShopFilter(""); setLink(emptyLink); setEntry(emptyTransaction()); setDetail(null); }}
        className={`max-w-56 truncate rounded-lg px-4 py-2 font-semibold ${scope === value ? "bg-brand-gold text-brand-navy" : "text-white hover:bg-brand-navy-hover"}`}>
        {value === "all" ? t("All", "الكل") : nameForSlot(value === "slot1" ? 1 : 2)}</button>)}</div>
    {error && <p role="alert" className="text-status-danger">{error === "load" ? t("Could not load partners. Check the filters and try again.", "تعذر تحميل الشركاء. تحقق من عوامل التصفية وحاول مجددًا.")
      : error === "save" ? t("Could not save. Check the details, active shop and settlement type, then try again.", "تعذر الحفظ. تحقق من البيانات والفرع النشط ونوع التسوية ثم حاول مجددًا.")
      : t("Could not export the statement.", "تعذر تصدير الكشف.")}</p>}
    {editing && <form onSubmit={submitPartner} className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <h2 className="text-lg font-bold">{editing === "new" ? t("Add partner", "إضافة شريك") : t("Edit partner", "تعديل الشريك")}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {([["nameEn", t("English name", "الاسم بالإنجليزية"), true], ["nameAr", t("Arabic name", "الاسم بالعربية"), true],
          ["phone", t("Mobile", "الجوال"), true], ["nationalIdNo", t("National ID", "رقم الهوية"), false], ["email", t("Email", "البريد الإلكتروني"), false],
          ["address", t("Address", "العنوان"), false], ["bankIban", t("IBAN", "الآيبان"), false], ["notes", t("Notes", "ملاحظات"), false]] as const).map(([key, label, required]) =>
          <label key={key}>{label}<input className={inputClass} required={required} value={partner[key]} maxLength={key === "phone" || key === "nationalIdNo" ? 10 : undefined}
            inputMode={key === "phone" || key === "nationalIdNo" ? "numeric" : undefined} type={key === "email" ? "email" : "text"}
            onChange={(e) => setPartner({ ...partner, [key]: key === "phone" || key === "nationalIdNo" ? digitsOnly(e.target.value, 10) : e.target.value })} /></label>)}
        <label>{t("Bank", "البنك")}<select className={inputClass} value={partner.bankId} onChange={(e) => setPartner({ ...partner, bankId: e.target.value })}>
          <option value="">{t("Select", "اختر")}</option>{list?.banks.map((b) => <option key={b.id} value={b.id}>{ar ? b.nameAr : b.nameEn}</option>)}</select></label>
        <label>{t("Status", "الحالة")}<select className={inputClass} value={partner.status} onChange={(e) => setPartner({ ...partner, status: e.target.value })}>
          <option value="ACTIVE">{statusLabel(true)}</option><option value="INACTIVE">{statusLabel(false)}</option></select></label>
      </div><div className="flex gap-2"><button className={buttonClass} disabled={busy}>{t("Save", "حفظ")}</button>
        <button type="button" className={buttonClass} onClick={() => setEditing(null)}>{t("Cancel", "إلغاء")}</button></div>
    </form>}
    {!id && <><div className="grid gap-3 sm:grid-cols-2"><label>{t("Search", "بحث")}<input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      <label>{t("Status", "الحالة")}<select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("All", "الكل")}</option>
        <option value="ACTIVE">{statusLabel(true)}</option><option value="INACTIVE">{statusLabel(false)}</option></select></label></div>
      <div className="overflow-x-auto rounded-xl border border-border bg-surface p-4"><table className="w-full text-start text-sm"><thead><tr>
        {[t("Code", "الرمز"), t("Name", "الاسم"), t("Mobile", "الجوال"), t("Status", "الحالة"), t("Actions", "الإجراءات")].map((label) => <th key={label} className="border-b border-border p-2 text-start">{label}</th>)}</tr></thead>
        <tbody>{filtered.map((p) => <tr key={p.id}><td className="border-b border-border p-2">{p.partnerCode}</td><td className="border-b border-border p-2">{ar ? p.nameAr : p.nameEn}</td>
          <td className="border-b border-border p-2">{p.phone}</td><td className="border-b border-border p-2">{statusLabel(p.status === "ACTIVE")}</td>
          <td className="border-b border-border p-2"><div className="flex gap-3"><button className="underline" onClick={() => edit(p)}>{t("Edit", "تعديل")}</button>
            <Link className="underline" href={`/partners/${p.id}`}>{t("Statement", "الكشف")}</Link></div></td></tr>)}</tbody></table>
        {!filtered.length && <p className="p-3 text-muted">{t("No partners found.", "لا يوجد شركاء.")}</p>}</div>
      <div className="print-only"><PrintLayout title={t("Partners", "الشركاء")} company={selectedCompany} consolidated={scope === "all"}><p data-print-summary className="mb-4">{t("Partners", "الشركاء")}: {filtered.length}</p><table className="w-full text-start text-sm">
        <thead><tr>{listColumns.map((column) => <th key={column.key} data-print-code={["code", "phone"].includes(column.key) ? "" : undefined} className="border-b p-2 text-start">{column.header}</th>)}</tr></thead>
        <tbody>{listRows.map((row) => <tr key={row.code}>{listColumns.map((column) => <td key={column.key} data-print-code={["code", "phone"].includes(column.key) ? "" : undefined} className="border-b p-2">{row[column.key as keyof typeof row]}</td>)}</tr>)}</tbody>
      </table></PrintLayout></div></>}
    {id && detail && <>
      <article className="rounded-xl border border-border bg-surface p-4"><div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-xl font-bold">{detail.partner.partnerCode} — {ar ? detail.partner.nameAr : detail.partner.nameEn}</h2><p>{detail.partner.phone} · {statusLabel(detail.partner.status === "ACTIVE")}</p></div>
        <button type="button" className={buttonClass} onClick={() => edit(detail.partner)}>{t("Edit partner", "تعديل الشريك")}</button></div></article>
      <div className="grid gap-3 sm:grid-cols-2"><article className="rounded-xl border border-border bg-surface p-4"><h2>{t("Fixed payouts", "الدفعات الثابتة")}</h2><p className="text-2xl font-bold">{detail.totals.payout} {t("SAR", "ر.س")}</p></article>
        <article className="rounded-xl border border-border bg-surface p-4"><h2>{t("Asset receipts", "مقبوضات الأصول")}</h2><p className="text-2xl font-bold">{detail.totals.receipt} {t("SAR", "ر.س")}</p></article></div>
      <article className="rounded-xl border border-border bg-surface p-4"><h2 className="text-lg font-bold">{t("Shop agreements", "اتفاقيات الفروع")}</h2>
        <p className="text-sm text-muted">{t("Monthly amounts are current terms; transactions record actual payments and receipts.", "المبالغ الشهرية هي الشروط الحالية؛ وتسجل العمليات المدفوعات والمقبوضات الفعلية.")}</p>
        <ul className="my-3 divide-y divide-border">{detail.links.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>{shopName(item.shop)} · {typeLabel(item.settlementType)} · {item.settlementType === "FIXED_PAYOUT" ? `${item.monthlyFixedAmount} ${t("SAR / month", "ر.س / شهر")} · ` : ""}{statusLabel(item.isActive)}</span>
          <button type="button" className="underline" onClick={() => setLink({ shopId: item.shopId, settlementType: item.settlementType, monthlyFixedAmount: item.monthlyFixedAmount, isActive: item.isActive })}>{t("Edit", "تعديل")}</button></li>)}</ul>
        <form onSubmit={submitLink} className="grid items-end gap-3 md:grid-cols-4">
          <label>{t("Shop", "الفرع")}<select required className={inputClass} value={link.shopId} onChange={(e) => {
            const shop = eligibleShops.find((s) => s.id === e.target.value);
            setLink({ shopId: e.target.value, settlementType: shop?.settlementType === "VARIABLE_ASSET_RECEIPT" ? "VARIABLE_ASSET_RECEIPT" : "FIXED_PAYOUT", monthlyFixedAmount: "", isActive: true });
          }}><option value="">{t("Select", "اختر")}</option>{eligibleShops.map((s) => <option key={s.id} value={s.id}>{shopName(s)}</option>)}</select></label>
          <label>{t("Settlement", "التسوية")}<select className={inputClass} value={link.settlementType} onChange={(e) => setLink({ ...link, settlementType: e.target.value })}>
            <option value="FIXED_PAYOUT">{typeLabel("FIXED_PAYOUT")}</option><option value="VARIABLE_ASSET_RECEIPT">{typeLabel("VARIABLE_ASSET_RECEIPT")}</option></select></label>
          {link.settlementType === "FIXED_PAYOUT" && <label>{t("Monthly amount (SAR)", "المبلغ الشهري (ر.س)")}<input required className={inputClass} inputMode="decimal" value={link.monthlyFixedAmount} onChange={(e) => setLink({ ...link, monthlyFixedAmount: e.target.value })} /></label>}
          <div className="flex flex-wrap items-center gap-2"><label><input type="checkbox" checked={link.isActive} onChange={(e) => setLink({ ...link, isActive: e.target.checked })} /> {t("Active", "نشط")}</label>
            <button className={buttonClass} disabled={busy}>{t("Save agreement", "حفظ الاتفاقية")}</button></div>
        </form></article>
      <article className="rounded-xl border border-border bg-surface p-4"><h2 className="text-lg font-bold">{t("Record payout or receipt", "تسجيل دفعة أو مقبوض")}</h2>
        <form onSubmit={submitEntry} className="mt-3 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label>{t("Shop", "الفرع")}<select required className={inputClass} value={entry.shopId} onChange={(e) => {
            const item = detail.links.find((l) => l.shopId === e.target.value);
            setEntry({ ...entry, shopId: e.target.value, txnType: item?.settlementType ?? "FIXED_PAYOUT" });
          }}><option value="">{t("Select", "اختر")}</option>{detail.links.filter((l) => l.isActive).map((l) => <option key={l.id} value={l.shopId}>{shopName(l.shop)}</option>)}</select></label>
          <label>{t("Type", "النوع")}<input className={inputClass} value={typeLabel(entry.txnType)} readOnly /></label>
          <label>{t("Transaction date", "تاريخ العملية")}<input required type="date" className={inputClass} value={entry.txnDate} onChange={(e) => setEntry({ ...entry, txnDate: e.target.value })} /></label>
          <label>{t("Settlement month", "شهر التسوية")}<input required type="month" className={inputClass} value={entry.txnMonth} onChange={(e) => setEntry({ ...entry, txnMonth: e.target.value })} /></label>
          <label>{t("Amount (SAR)", "المبلغ (ر.س)")}<input required inputMode="decimal" className={inputClass} value={entry.amount} onChange={(e) => setEntry({ ...entry, amount: e.target.value })} /></label>
          <label>{t("Payment", "الدفع")}<select className={inputClass} value={entry.paymentMethod} onChange={(e) => setEntry({ ...entry, paymentMethod: e.target.value })}>
            {["CASH", "CARD", "TRANSFER"].map((method) => <option key={method} value={method}>{paymentLabel(method)}</option>)}</select></label>
          <label>{t("Reference", "المرجع")}<input className={inputClass} value={entry.refNo} onChange={(e) => setEntry({ ...entry, refNo: e.target.value })} /></label>
          <label>{t("Remarks", "ملاحظات")}<input className={inputClass} value={entry.remarks} onChange={(e) => setEntry({ ...entry, remarks: e.target.value })} /></label>
          <button className={buttonClass} disabled={busy}>{t("Record", "تسجيل")}</button>
        </form></article>
      <article className="rounded-xl border border-border bg-surface p-4"><h2 className="text-lg font-bold">{t("Statement filters", "تصفية الكشف")}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><label>{t("From", "من")}<input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>{t("To", "إلى")}<input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <label>{t("Shop", "الفرع")}<select className={inputClass} value={shopFilter} onChange={(e) => setShopFilter(e.target.value)}><option value="">{t("All", "الكل")}</option>
            {detail.links.map((l) => <option key={l.id} value={l.shopId}>{shopName(l.shop)}</option>)}</select></label>
          <label>{t("Type", "النوع")}<select className={inputClass} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}><option value="">{t("All", "الكل")}</option>
            <option value="FIXED_PAYOUT">{typeLabel("FIXED_PAYOUT")}</option><option value="VARIABLE_ASSET_RECEIPT">{typeLabel("VARIABLE_ASSET_RECEIPT")}</option></select></label></div></article>
      <article className="rounded-xl border border-border bg-surface p-4"><h2 className="text-lg font-bold">{t("Monthly asset receipt trend", "الاتجاه الشهري لمقبوضات الأصول")}</h2>
        {detail.trend.length ? <div className="mt-3 space-y-2">{detail.trend.map((item) => <div key={item.month} className="grid grid-cols-[5rem_1fr_auto] items-center gap-3 text-sm">
          <span>{item.month}</span><div className="h-3 rounded bg-background"><div className="h-3 rounded bg-brand-gold" style={{ width: `${Number(item.amount) / Math.max(...detail.trend.map((v) => Number(v.amount))) * 100}%` }} /></div><span>{item.amount} {t("SAR", "ر.س")}</span></div>)}</div>
          : <p className="text-muted">{t("No receipts in this period.", "لا توجد مقبوضات في هذه الفترة.")}</p>}</article>
      <article className="overflow-x-auto rounded-xl border border-border bg-surface p-4"><h2 className="mb-3 text-lg font-bold">{t("Transactions", "العمليات")}</h2>{table(detail.rows)}
        {!detail.rows.length && <p className="p-3 text-muted">{t("No transactions in this period.", "لا توجد عمليات في هذه الفترة.")}</p>}</article>
      <div className="print-only"><PrintLayout title={`${t("Partner statement", "كشف الشريك")} — ${ar ? detail.partner.nameAr : detail.partner.nameEn}`}
        reference={detail.partner.partnerCode} company={selectedCompany} consolidated={scope === "all"}
        subtitle={from && to ? `${from} — ${to}` : from ? `${t("From", "من")} ${from}` : to ? `${t("To", "إلى")} ${to}` : t("All periods", "كل الفترات")}>
        {(scope === "all" ? detail.companies : selectedCompany ? [selectedCompany] : []).map((company) => <section key={company.id} className="mb-8">
          {scope === "all" && detail.companies.length > 1 && <h2 className="mb-2 border-b border-brand-gold font-bold">{ar ? company.nameAr : company.nameEn}</h2>}
          <p>{t("Mobile", "الجوال")}: <span dir="ltr">{detail.partner.phone}</span></p>
          <PrintSummary items={[
            { label: t("Fixed payouts", "الدفعات الثابتة"), value: `${detail.companyTotals.find((v) => v.companyId === company.id)?.payout ?? "—"} ${t("SAR", "ر.س")}` },
            { label: t("Asset receipts", "مقبوضات الأصول"), value: `${detail.companyTotals.find((v) => v.companyId === company.id)?.receipt ?? "—"} ${t("SAR", "ر.س")}` }]} />
          {table(detail.rows.filter((row) => row.companyId === company.id), company.id)}
        </section>)}
      </PrintLayout></div>
    </>}
  </section>;
}
