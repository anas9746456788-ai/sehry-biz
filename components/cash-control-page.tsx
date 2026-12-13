"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { Prisma } from "@prisma/client";
import { useLanguage } from "@/components/app-shell";
import { useCompanyLabels } from "@/components/company-labels";
import { buttonClass, inputClass, responseError } from "@/components/company-shared";
import { DocumentCard } from "@/components/document-card";
import { PrintLayout, PrintSummary } from "@/components/print-layout";
import type { cashControlSummary, DepositRecord } from "@/lib/cash-control";
import { cashDepositStatusLabels, cashVarianceLabels, cashVarianceStatus } from "@/lib/cash-control-calc";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { saudiToday } from "@/lib/expiry";
import { formatSalesMoney } from "@/lib/sales-shared";
import type { JsonSafe } from "@/lib/serialize";

type Deposit = JsonSafe<DepositRecord>;
type Company = Deposit["company"];
type Data = {
  deposits: Deposit[]; summary: JsonSafe<Awaited<ReturnType<typeof cashControlSummary>>>; companies: Company[];
  shops: { id: string; companyId: string; shopCode: string; nameEn: string; nameAr: string; status: string }[];
};
const amountPattern = /^\d{1,13}(?:\.\d{1,2})?$/;

export function CashControlPage() {
  const { language } = useLanguage(), ar = language === "ar";
  const { lockedScope } = useCompanyLabels();
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [data, setData] = useState<Data | null>(null), [companies, setCompanies] = useState<Company[]>([]);
  const [filters, setFilters] = useState({ companyId: "", shopId: "", from: "", to: "", status: "" });
  const [tab, setTab] = useState<"cash" | "deposits">("cash");
  const [revision, setRevision] = useState(0), [loading, setLoading] = useState(true), [saving, setSaving] = useState(false);
  const [error, setError] = useState(""), [rejecting, setRejecting] = useState(""), [reason, setReason] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(() => ({ shopId: "", depositDate: saudiToday().toISOString().slice(0, 10), amount: "", bankNameOrAccount: "",
    referenceNo: "", depositedByName: "", coveredFromDate: "", coveredToDate: "", notes: "", verifyNow: true }));
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/cash-deposits?${new URLSearchParams(filters)}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(await responseError(response));
      return response.json() as Promise<Data>;
    }).then((result) => { if (!controller.signal.aborted) { setData(result); setCompanies(result.companies); setLoading(false); } })
      .catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load cash control:", cause); setError("LOAD_FAILED"); setLoading(false); } });
    return () => controller.abort();
  }, [filters, revision]);
  function filter(next: Partial<typeof filters>) { setLoading(true); setError(""); setData(null); setFilters((old) => ({ ...old, ...next })); }
  const reload = () => { setLoading(true); setRevision((v) => v + 1); };
  async function review(id: string, action: "VERIFY" | "REJECT") {
    if (action === "VERIFY" && !window.confirm(t("Verify this deposit and post it to the bank account?", "هل تريد اعتماد هذا الإيداع وترحيله إلى حساب البنك؟"))) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/cash-deposits/${id}`, { method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify(action === "VERIFY" ? { action } : { action, rejectionReason: reason }) });
      if (!response.ok) throw new Error(await responseError(response));
      setRejecting(""); setReason(""); reload();
    } catch (cause) { console.error("Could not review deposit:", cause); setError(cause instanceof Error ? cause.message : "SAVE_FAILED"); }
    finally { setSaving(false); }
  }
  async function record(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    try {
      const body = new FormData(); body.set("payload", JSON.stringify(form)); if (file) body.set("file", file);
      const response = await fetch("/api/cash-deposits", { method: "POST", body });
      if (!response.ok) throw new Error(await responseError(response));
      setForm((old) => ({ ...old, amount: "", referenceNo: "", depositedByName: "", coveredFromDate: "", coveredToDate: "", notes: "" }));
      setFile(null); setShowForm(false); setTab("deposits"); reload();
    } catch (cause) { console.error("Could not record deposit:", cause); setError(cause instanceof Error ? cause.message : "SAVE_FAILED"); }
    finally { setSaving(false); }
  }
  const messages: Record<string, [string, string]> = {
    DEPOSIT_ALREADY_REVIEWED: ["This deposit has already been reviewed.", "تمت مراجعة هذا الإيداع مسبقًا."],
    REJECTION_REASON_REQUIRED: ["Enter a rejection reason.", "أدخل سبب الرفض."],
    INVALID_DEPOSIT_AMOUNT: ["Enter a valid deposit amount.", "أدخل مبلغ إيداع صحيحًا."],
    BANK_REQUIRED: ["Enter the bank name or account.", "أدخل اسم البنك أو الحساب."],
    INACTIVE_SHOP: ["This shop is inactive.", "هذا الفرع غير نشط."],
    FILE_TOO_LARGE: ["Choose an image no larger than 5 MB.", "اختر صورة لا تتجاوز ٥ ميجابايت."],
    CONCURRENT_UPDATE: ["Another update was recorded. Reload and try again.", "تم تسجيل تحديث آخر. أعد التحميل وحاول مجددًا."],
  };
  const name = (item: { nameEn: string; nameAr: string }) => ar ? item.nameAr : item.nameEn;
  const sar = t("SAR", "ر.س");
  const kpis = data ? [
    { label: t("Total Branch Cash on Hand", "إجمالي النقد في الفروع"), value: `${formatSalesMoney(data.summary.kpis.cashOnHand)} ${sar}` },
    { label: t("Deposits Pending Verification", "إيداعات بانتظار التحقق"), value: `${data.summary.kpis.pendingCount} · ${formatSalesMoney(data.summary.kpis.pendingAmount)} ${sar}` },
    { label: t("Verified Deposits (This Month)", "الإيداعات المعتمدة (هذا الشهر)"), value: `${formatSalesMoney(data.summary.kpis.verifiedThisMonth)} ${sar}` },
    { label: t("Net Cash Variance (This Month)", "صافي فروقات النقد (هذا الشهر)"),
      value: `${formatSalesMoney(data.summary.kpis.netVarianceThisMonth)} ${sar} · ${cashVarianceLabels[cashVarianceStatus(data.summary.kpis.netVarianceThisMonth)!][ar ? 1 : 0]}` },
  ] : [];
  const cashColumns = [
    { key: "shop", header: t("Shop", "الفرع") }, { key: "company", header: t("Company", "الشركة") },
    { key: "counterCash", header: t("Counter cash", "نقد الصندوق") }, { key: "codCashHandover", header: t("COD handed over", "تسليمات الدفع عند الاستلام") },
    { key: "branchCashExpenses", header: t("Branch cash expenses", "مصروفات الفرع النقدية") }, { key: "verifiedDeposits", header: t("Verified deposits", "الإيداعات المعتمدة") },
    { key: "netVariance", header: t("Net variance", "صافي الفروقات") }, { key: "cashAtBranch", header: t("Current cash at branch", "النقد الحالي بالفرع") },
    { key: "pendingDeposits", header: t("Pending deposits", "إيداعات قيد التحقق") },
  ];
  const depositColumns = [
    { key: "date", header: t("Deposit date", "تاريخ الإيداع") }, { key: "company", header: t("Company", "الشركة") }, { key: "shop", header: t("Shop", "الفرع") },
    { key: "amount", header: t("Amount", "المبلغ") }, { key: "bank", header: t("Bank / account", "البنك / الحساب") }, { key: "reference", header: t("Reference", "المرجع") },
    { key: "depositedBy", header: t("Deposited by", "أودعه") }, { key: "covered", header: t("Covered period", "الفترة المغطاة") },
    { key: "status", header: t("Status", "الحالة") }, { key: "submittedBy", header: t("Submitted by", "قدمه") }, { key: "verifiedBy", header: t("Reviewed by", "راجعه") },
    { key: "notes", header: t("Notes", "ملاحظات") },
  ];
  const columns = tab === "cash" ? cashColumns : depositColumns;
  const numeric = ["counterCash", "codCashHandover", "branchCashExpenses", "verifiedDeposits", "netVariance", "cashAtBranch", "pendingDeposits", "amount"];
  const rows: Record<string, string>[] = tab === "cash" ? (data?.summary.shops ?? []).filter((row) => !filters.shopId || row.shop.id === filters.shopId).map((row) => ({
    shop: `${row.shop.shopCode} — ${name(row.shop)}`, company: name(row.shop.company), counterCash: row.counterCash, codCashHandover: row.codCashHandover,
    branchCashExpenses: row.branchCashExpenses, verifiedDeposits: row.verifiedDeposits, netVariance: row.netVariance, cashAtBranch: row.cashAtBranch, pendingDeposits: row.pendingDeposits,
  })) : (data?.deposits ?? []).map((row) => ({
    date: row.depositDate.slice(0, 10), company: name(row.company), shop: `${row.shop.shopCode} — ${name(row.shop)}`, amount: row.amount,
    bank: row.bankNameOrAccount, reference: row.referenceNo ?? "", depositedBy: row.depositedByName ?? "",
    covered: [row.coveredFromDate?.slice(0, 10), row.coveredToDate?.slice(0, 10)].filter(Boolean).join(" — "),
    status: cashDepositStatusLabels[row.status][ar ? 1 : 0] + (row.rejectionReason ? ` — ${row.rejectionReason}` : ""),
    submittedBy: row.submittedBy.fullName, verifiedBy: row.verifiedBy?.fullName ?? "", notes: row.notes ?? "",
  }));
  const table = (print = false) => <table className="w-full border-collapse text-start text-sm tabular-nums"><thead><tr>
    {columns.map((col) => <th key={col.key} className="border-b border-border p-2 text-start" data-print-numeric={numeric.includes(col.key) ? "" : undefined}>{col.header}</th>)}
    {tab === "deposits" && <th className="border-b border-border p-2 text-start">{t("Slip", "الإيصال")}</th>}
    {tab === "deposits" && !print && <th className="border-b border-border p-2 text-start">{t("Actions", "الإجراءات")}</th>}
  </tr></thead><tbody>{rows.map((row, index) => {
    const deposit = tab === "deposits" ? data?.deposits[index] : undefined;
    return <tr key={deposit?.id ?? index}>
      {columns.map((col) => <td key={col.key} className="border-b border-border p-2" data-print-numeric={numeric.includes(col.key) ? "" : undefined} data-print-code={col.key === "date" ? "" : undefined}>
        {numeric.includes(col.key) ? formatSalesMoney(row[col.key]) : row[col.key]}</td>)}
      {deposit && <td className="border-b border-border p-2">{deposit.slipImageUrl && <a href={deposit.slipImageUrl} target="_blank" rel="noreferrer">
        <Image src={deposit.slipImageUrl} alt={t("Deposit slip", "إيصال الإيداع")} width={100} height={80} unoptimized className="max-h-20 max-w-24 object-contain" /></a>}</td>}
      {deposit && !print && <td className="border-b border-border p-2">{deposit.status === "SUBMITTED" && (rejecting === deposit.id
        ? <div className="flex min-w-56 flex-col gap-2"><input aria-label={t("Rejection reason", "سبب الرفض")} placeholder={t("Rejection reason", "سبب الرفض")} maxLength={300} className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="flex gap-2"><button type="button" className={buttonClass} disabled={saving || !reason.trim()} onClick={() => void review(deposit.id, "REJECT")}>{t("Confirm rejection", "تأكيد الرفض")}</button>
            <button type="button" className={buttonClass} disabled={saving} onClick={() => { setRejecting(""); setReason(""); }}>{t("Cancel", "إلغاء")}</button></div></div>
        : <div className="flex flex-wrap gap-2"><button type="button" className="underline" disabled={saving} onClick={() => void review(deposit.id, "VERIFY")}>{t("Verify", "اعتماد")}</button>
          <button type="button" className="underline" disabled={saving} onClick={() => { setRejecting(deposit.id); setReason(""); }}>{t("Reject", "رفض")}</button></div>)}</td>}
    </tr>;
  })}</tbody>
    {tab === "cash" && rows.length > 0 && <tfoot><tr>{columns.map((col, index) => <td key={col.key} className="border-t border-border p-2 font-bold" data-print-numeric={numeric.includes(col.key) ? "" : undefined}>
      {index === 0 ? t("Total", "الإجمالي") : numeric.includes(col.key) ? formatSalesMoney(rows.reduce((sum, row) => sum.plus(row[col.key]), new Prisma.Decimal(0)).toFixed(2)) : ""}</td>)}</tr></tfoot>}
  </table>;
  async function excel() {
    try { await exportToXlsx({
      columns: tab === "deposits" ? [...columns, { key: "slip", header: t("Slip", "الإيصال") }] : columns,
      rows: tab === "deposits" ? rows.map((row, index) => ({ ...row, slip: data?.deposits[index].slipImageUrl ?? "" })) : rows,
      fileName: tab === "cash" ? "cash-in-hand-summary" : "deposit-register",
      sheetName: tab === "cash" ? t("Cash in hand", "النقد بالفروع") : t("Deposit register", "سجل الإيداعات"),
    }); }
    catch (cause) { console.error("Could not export cash control:", cause); setError("EXPORT_FAILED"); }
  }
  const activeShops = (data?.shops ?? []).filter((shop) => shop.status === "ACTIVE");
  const validAmount = amountPattern.test(form.amount) && Number(form.amount) > 0;
  const title = tab === "cash" ? t("Cash-in-Hand Summary", "ملخص النقد بالفروع") : t("Deposit Register", "سجل الإيداعات");
  return <section className="space-y-4">
    <div className="flex flex-wrap justify-between gap-3"><h1 className="text-2xl font-bold">{t("Cash Control & Deposits", "الرقابة النقدية والإيداعات")}</h1>
      <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} disabled={saving} onClick={() => setShowForm((v) => !v)}>{t("Record bank deposit", "تسجيل إيداع بنكي")}</button>
        <button type="button" disabled={loading || !data} className={buttonClass} onClick={() => { try { exportToPdf(); } catch (cause) { console.error(cause); setError("PRINT_FAILED"); } }}>{t("Print A4", "طباعة A4")}</button>
        <button type="button" disabled={loading || !data} className={buttonClass} onClick={() => void excel()}>{t("Export Excel", "تصدير Excel")}</button></div></div>
    {error && <p role="alert" className="text-status-danger">{(messages[error] ?? ["Could not complete the request. Please try again.", "تعذر إكمال الطلب. حاول مجددًا."])[ar ? 1 : 0]}</p>}
    <div role="group" aria-label={t("Company", "الشركة")} className="flex max-w-full flex-wrap gap-1 rounded-xl border border-border bg-surface p-1 shadow-sm">
      {[...(lockedScope ? [] : [{ id: "", label: t("All", "الكل") }]), ...companies.map((c) => ({ id: c.id, label: name(c) }))].map((item) =>
        <button key={item.id || "all"} type="button" disabled={saving} aria-pressed={filters.companyId === item.id || (!!lockedScope && !filters.companyId)} title={item.label}
          onClick={() => { if (filters.companyId !== item.id) filter({ companyId: item.id, shopId: "" }); }}
          className={`max-w-56 truncate rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${filters.companyId === item.id || (!!lockedScope && !filters.companyId) ? "bg-brand-navy text-white" : "text-muted hover:bg-background hover:text-foreground"}`}>{item.label}</button>)}
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{kpis.map((item) => <article key={item.label} className="rounded-xl border border-border bg-surface p-4">
      <h2 className="text-sm text-muted">{item.label}</h2><strong className="mt-2 block text-xl tabular-nums">{item.value}</strong></article>)}</div>
    {showForm && <form onSubmit={record} className="space-y-4 rounded-xl border border-brand-gold/50 bg-surface p-4">
      <h2 className="text-xl font-bold">{t("Record bank deposit", "تسجيل إيداع بنكي")}</h2>
      <fieldset disabled={saving} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <label>{t("Shop", "الفرع")}<select required className={inputClass} value={form.shopId} onChange={(e) => setForm({ ...form, shopId: e.target.value })}><option value="">{t("Select shop", "اختر الفرع")}</option>
            {activeShops.map((s) => <option key={s.id} value={s.id}>{s.shopCode} — {name(s)}</option>)}</select></label>
          <label>{t("Deposit date", "تاريخ الإيداع")}<input required type="date" className={inputClass} value={form.depositDate} onChange={(e) => setForm({ ...form, depositDate: e.target.value })} /></label>
          <label>{t("Amount (SAR)", "المبلغ (ر.س)")}<input required type="number" inputMode="decimal" min="0.01" step="0.01" className={`${inputClass} tabular-nums`} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
          <label>{t("Bank / account", "البنك / الحساب")}<input required maxLength={150} className={inputClass} value={form.bankNameOrAccount} onChange={(e) => setForm({ ...form, bankNameOrAccount: e.target.value })} /></label>
          <label>{t("Reference number", "رقم المرجع")}<input maxLength={100} className={inputClass} value={form.referenceNo} onChange={(e) => setForm({ ...form, referenceNo: e.target.value })} /></label>
          <label>{t("Deposited by", "أودعه")}<input maxLength={150} className={inputClass} value={form.depositedByName} onChange={(e) => setForm({ ...form, depositedByName: e.target.value })} /></label>
          <label>{t("Covered from", "يغطي من")}<input type="date" className={inputClass} value={form.coveredFromDate} onChange={(e) => setForm({ ...form, coveredFromDate: e.target.value })} /></label>
          <label>{t("Covered to", "يغطي إلى")}<input type="date" className={inputClass} value={form.coveredToDate} onChange={(e) => setForm({ ...form, coveredToDate: e.target.value })} /></label>
          <label>{t("Notes", "ملاحظات")}<input maxLength={500} className={inputClass} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.verifyNow} onChange={(e) => setForm({ ...form, verifyNow: e.target.checked })} />{t("Verify and post now", "اعتماد وترحيل الآن")}</label>
        <div className="max-w-xs"><DocumentCard label={t("Deposit slip", "إيصال الإيداع")} galleryLabel={t("Gallery / File", "المعرض / ملف")} file={file} onChoose={setFile} onRemove={() => setFile(null)} /></div>
      </fieldset>
      <div className="flex flex-wrap gap-2"><button className={buttonClass} disabled={saving || !validAmount || !form.shopId || !form.bankNameOrAccount.trim()}>{saving ? t("Saving...", "جارٍ الحفظ...") : t("Save deposit", "حفظ الإيداع")}</button>
        <button type="button" className={buttonClass} disabled={saving} onClick={() => setShowForm(false)}>{t("Close", "إغلاق")}</button></div>
    </form>}
    <div className="flex flex-wrap gap-2">{(["cash", "deposits"] as const).map((key) => <button key={key} type="button" className={`${buttonClass} ${tab === key ? "border-brand-gold" : ""}`} aria-pressed={tab === key} onClick={() => setTab(key)}>
      {key === "cash" ? t("Cash-in-Hand Summary", "ملخص النقد بالفروع") : t("Deposit Register & Verification", "سجل الإيداعات والتحقق")}</button>)}</div>
    <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <label>{t("Shop", "الفرع")}<select className={inputClass} value={filters.shopId} onChange={(e) => filter({ shopId: e.target.value })}><option value="">{t("All", "الكل")}</option>
        {data?.shops.map((s) => <option key={s.id} value={s.id}>{s.shopCode} — {name(s)}</option>)}</select></label>
      {tab === "deposits" && <>
        <label>{t("From", "من")}<input type="date" className={inputClass} value={filters.from} onChange={(e) => filter({ from: e.target.value })} /></label>
        <label>{t("To", "إلى")}<input type="date" className={inputClass} value={filters.to} onChange={(e) => filter({ to: e.target.value })} /></label>
        <label>{t("Status", "الحالة")}<select className={inputClass} value={filters.status} onChange={(e) => filter({ status: e.target.value })}><option value="">{t("All", "الكل")}</option>
          {Object.entries(cashDepositStatusLabels).map(([key, label]) => <option key={key} value={key}>{label[ar ? 1 : 0]}</option>)}</select></label></>}
    </fieldset>
    {loading ? <p role="status">{t("Loading...", "جارٍ التحميل...")}</p> : <div className="overflow-x-auto rounded-xl border border-border bg-surface">{table()}{!rows.length && <p className="p-4">{t("No records found.", "لا توجد سجلات.")}</p>}</div>}
    <div className="print-only"><PrintLayout title={title} company={companies.find((c) => c.id === filters.companyId)} consolidated={!filters.companyId}
      subtitle={tab === "deposits" ? [filters.from, filters.to].filter(Boolean).join(" — ") : undefined}>
      <PrintSummary items={kpis} />
      {table(true)}
    </PrintLayout></div>
  </section>;
}
