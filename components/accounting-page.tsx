"use client";

import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { useLanguage, useSessionUser } from "@/components/app-shell";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout, PrintSummary } from "@/components/print-layout";
import type { DashboardScope } from "@/lib/dashboard-types";
import { useCompanyLabels } from "@/components/company-labels";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { BankReconciliationPage } from "@/components/bank-reconciliation-page";
import { FiscalPeriodsPage } from "@/components/fiscal-periods-page";

type Company = { id: string; companySlot: number; nameEn: string; nameAr: string; vatTrn: string; crNumber: string; logoUrl: string | null };
type Account = { id: string; accountCode: string; nameEn: string; nameAr: string; accountType: string; isActive?: boolean };
type Shop = { id: string; shopCode: string; nameEn: string; nameAr: string; companyId: string };
type JournalLine = { id: string; accountId: string; shopId: string | null; debit: string; credit: string; narration: string | null;
  account: { accountCode: string; nameEn: string; nameAr: string; accountType: string } };
type Entry = { id: string; voucherNo: string; companyId: string; entryDate: string; refTable: string; refId: string; description: string | null;
  isReversal: boolean; reversedEntryId: string | null; isLocked: boolean; postedByName: string; createdAt: string;
  company: Company; lines: JournalLine[] };
type Ledger = Account & { debit: string; credit: string; balance: string };
type Pending = { sales: number; bills: number; expenses: number; payroll: number; total: number };
type Report = { scope: DashboardScope; companies: Company[]; shops: Shop[]; accounts: Account[]; pending: Pending;
  summary: { entryCount: number; reversalCount: number; debit: string; credit: string }; ledger: Ledger[]; entries: Entry[] };
type AuditRow = { id: string; userId: string | null; tableName: string; recordId: string; action: string;
  oldValuesJson: unknown; newValuesJson: unknown; createdAt: string; actor: string };
type AuditData = { rows: AuditRow[]; tables: string[] };

function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

async function dataResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.json() as { error?: string };
    throw new Error(body.error ?? "SERVER_ERROR");
  }
  return response.json() as Promise<T>;
}

export function AccountingPage() {
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [tab, setTab] = useState<"journal" | "ledger" | "audit" | "bank" | "periods">("journal");
  const { lockedScope, scopeOptions } = useCompanyLabels();
  const isAdmin = useSessionUser()?.role === "FULL_ACCESS_ADMIN";
  const [scopeState, setScope] = useState<DashboardScope>("all");
  const scope = lockedScope ?? scopeState;
  const [kind, setKind] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [accountId, setAccountId] = useState("");
  const [shopId, setShopId] = useState("");
  const [search, setSearch] = useState("");
  const [revision, setRevision] = useState(0);
  const [report, setReport] = useState<Report | null>(null);
  const [audit, setAudit] = useState<AuditData | null>(null);
  const [auditTable, setAuditTable] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [reversalDate, setReversalDate] = useState(today);
  const [reason, setReason] = useState("");
  const [printMode, setPrintMode] = useState<"list" | "voucher">("list");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ scope, kind, ...(from ? { from } : {}), ...(to ? { to } : {}),
      ...(accountId ? { accountId } : {}), ...(shopId ? { shopId } : {}), ...(search ? { search } : {}) });
    fetch(`/api/accounting?${query}`, { cache: "no-store", signal: controller.signal })
      .then((response) => dataResponse<Report>(response)).then((value) => {
        if (controller.signal.aborted) return;
        setReport(value);
        setError("");
      }).catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          console.error("Could not load accounting:", cause);
          setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
        }
      });
    return () => controller.abort();
  }, [scope, kind, from, to, accountId, shopId, search, revision]);

  useEffect(() => {
    if (tab !== "audit") return;
    const controller = new AbortController();
    const query = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}),
      ...(auditTable ? { table: auditTable } : {}) });
    fetch(`/api/accounting/audit?${query}`, { cache: "no-store", signal: controller.signal })
      .then((response) => dataResponse<AuditData>(response)).then((value) => {
        if (controller.signal.aborted) return;
        setAudit(value);
        setError("");
      }).catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          console.error("Could not load audit log:", cause);
          setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
        }
      });
    return () => controller.abort();
  }, [tab, from, to, auditTable, revision]);

  const selected = report?.entries.find((entry) => entry.id === selectedId) ?? null;
  const selectedCompany = scope === "all" ? undefined :
    report?.companies.find((company) => company.companySlot === (scope === "slot1" ? 1 : 2));
  const sourceLabel = (value: string) => ({
    daily_pos_sales: t("Daily sales", "المبيعات اليومية"),
    purchase_bills: t("Purchase bill", "فاتورة مشتريات"),
    company_expenses: t("Expense", "مصروف"),
    payroll_runs: t("Payroll", "الرواتب"),
    journal_entry_reversals: t("Journal reversal", "عكس قيد"),
    journal_entries: t("General ledger", "دفتر الأستاذ"),
  }[value] ?? t("Business record", "سجل أعمال"));
  const actionLabel = (value: string) => ({
    POST: t("Posted", "مرحل"),
    REVERSE: t("Reversed", "معكوس"),
    CREDIT_NOTE: t("Credit note", "إشعار دائن"),
    CREATE: t("Created", "إنشاء"),
    UPDATE: t("Updated", "تحديث"),
    DELETE: t("Deleted", "حذف"),
    APPROVE: t("Approved", "اعتماد"),
  }[value] ?? value.replaceAll("_", " "));
  const money = (value: string) => new Intl.NumberFormat(ar ? "ar-SA" : "en-US", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(Number(value));
  const companyName = (company: Pick<Company, "nameEn" | "nameAr">) => ar ? company.nameAr : company.nameEn;
  const accountName = (account: Pick<Account, "accountCode" | "nameEn" | "nameAr">) =>
    `${account.accountCode} · ${ar ? account.nameAr : account.nameEn}`;
  const accountType = (value: string) => ({
    ASSET: t("Asset", "أصل"), LIABILITY: t("Liability", "التزام"), EQUITY: t("Equity", "حقوق الملكية"),
    REVENUE: t("Revenue", "إيراد"), COGS: t("Cost of sales", "تكلفة المبيعات"), EXPENSE: t("Expense", "مصروف"),
  }[value] ?? t("Account", "حساب"));
  const shopMap = useMemo(() => new Map(report?.shops.map((shop) => [shop.id, shop]) ?? []), [report?.shops]);
  const reversed = new Set(report?.entries.flatMap((entry) => entry.reversedEntryId ? [entry.reversedEntryId] : []) ?? []);

  async function synchronize() {
    if (!window.confirm(t(
      "Post all currently locked sales, purchase bills, expenses and approved payroll records that are still missing a journal voucher?",
      "ترحيل جميع سجلات المبيعات وفواتير المشتريات والمصروفات المقفلة ومسيرات الرواتب المعتمدة التي لا تحتوي على قيد يومية؟",
    ))) return;
    setBusy(true); setError("");
    try {
      await dataResponse(await fetch("/api/accounting", { method: "POST",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: true, scope }) }));
      setRevision((value) => value + 1);
    } catch (cause) {
      console.error("Could not synchronize accounting:", cause);
      setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
    } finally { setBusy(false); }
  }

  async function reverse() {
    if (!selected || !reason.trim()) return;
    setBusy(true); setError("");
    try {
      await dataResponse(await fetch(`/api/accounting/${selected.id}/reverse`, { method: "POST",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ date: reversalDate, reason: reason.trim() }) }));
      setSelectedId(""); setReason(""); setRevision((value) => value + 1);
    } catch (cause) {
      console.error("Could not reverse journal:", cause);
      setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
    } finally { setBusy(false); }
  }

  function print(mode: "list" | "voucher") {
    try {
      flushSync(() => setPrintMode(mode));
      exportToPdf();
    } catch (cause) { console.error("Could not print accounting report:", cause); setError("EXPORT_FAILED"); }
  }

  async function excel() {
    if (!report) return;
    try {
      if (tab === "ledger") {
        await exportToXlsx({ fileName: "general-ledger", sheetName: "General Ledger", columns: [
          { key: "company", header: t("Company", "الشركة") }, { key: "account", header: t("Account", "الحساب") },
          { key: "debit", header: t("Debit (SAR)", "مدين (ر.س)") }, { key: "credit", header: t("Credit (SAR)", "دائن (ر.س)") },
          { key: "balance", header: t("Balance (SAR)", "الرصيد (ر.س)") },
        ], rows: report.ledger.map((row) => ({ company: selectedCompany ? companyName(selectedCompany) : t("All companies", "جميع الشركات"),
          account: accountName(row), debit: row.debit, credit: row.credit, balance: row.balance })) });
      } else if (tab === "audit" && audit) {
        await exportToXlsx({ fileName: "audit-log", sheetName: "Audit Log", columns: [
          { key: "date", header: t("Date", "التاريخ") }, { key: "actor", header: t("User", "المستخدم") },
          { key: "entity", header: t("Record", "السجل") }, { key: "reference", header: t("Reference", "المرجع") },
          { key: "action", header: t("Action", "الإجراء") },
        ], rows: audit.rows.map((row) => ({ date: row.createdAt, actor: row.actor, entity: sourceLabel(row.tableName),
          reference: row.recordId, action: actionLabel(row.action) })) });
      } else {
        await exportToXlsx({ fileName: "journal-vouchers", sheetName: "Journal Vouchers", columns: [
          { key: "company", header: t("Company", "الشركة") }, { key: "voucher", header: t("Voucher", "القيد") },
          { key: "date", header: t("Date", "التاريخ") }, { key: "source", header: t("Source", "المصدر") },
          { key: "account", header: t("Account", "الحساب") }, { key: "shop", header: t("Shop", "الفرع") },
          { key: "debit", header: t("Debit (SAR)", "مدين (ر.س)") }, { key: "credit", header: t("Credit (SAR)", "دائن (ر.س)") },
        ], rows: report.entries.flatMap((entry) => entry.lines.map((line) => ({
          company: companyName(entry.company), voucher: entry.voucherNo, date: entry.entryDate.slice(0, 10),
          source: sourceLabel(entry.refTable), account: accountName(line.account),
          shop: line.shopId ? shopMap.get(line.shopId)?.shopCode ?? "" : t("Head office", "المكتب الرئيسي"),
          debit: line.debit, credit: line.credit,
        }))) });
      }
    } catch (cause) { console.error("Could not export accounting:", cause); setError("EXPORT_FAILED"); }
  }

  const message = error === "GL_ACCOUNT_REQUIRED" ? t("A required account is inactive or missing. Review the chart of accounts.", "يوجد حساب مطلوب غير نشط أو مفقود. راجع دليل الحسابات.")
    : error === "JOURNAL_ALREADY_REVERSED" ? t("This voucher has already been reversed.", "تم عكس هذا القيد مسبقاً.")
    : error === "REVERSAL_CANNOT_BE_REVERSED" || error === "JOURNAL_ALREADY_REVERSED" ? t("This reversal cannot be reversed.", "لا يمكن عكس قيد العكس.")
    : t("Could not complete the request. Check the details and try again.", "تعذر إكمال العملية. تحقق من البيانات وحاول مجدداً.");
  const companyScopeName = (value: DashboardScope) => {
    if (value === "all") return t("All companies", "جميع الشركات");
    const slot = value === "slot1" ? 1 : 2;
    const company = report?.companies.find((item) => item.companySlot === slot);
    return company ? companyName(company) : (slot === 1 ? t("Company 1 (Not configured)", "الشركة 1 (غير مهيأة)") : t("Company 2 (Not configured)", "الشركة 2 (غير مهيأة)"));
  };
  const visibleScopeOptions = scopeOptions.filter((value) => {
    if (value === "all" || value === scope) return true;
    const slot = value === "slot1" ? 1 : 2;
    return Boolean(report?.companies.some((item) => item.companySlot === slot));
  });

  return <section className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h1 className="text-2xl font-bold">{t("General ledger", "دفتر الأستاذ العام")}</h1>
        <p className="mt-1 text-sm text-muted">{t("Locked journals, reversals and the complete audit trail", "القيود المقفلة والعكس وسجل المراجعة الكامل")}</p></div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass} onClick={() => void excel()} disabled={!report}>{t("Export Excel", "تصدير Excel")}</button>
        <button type="button" className={buttonClass} onClick={() => print(tab === "journal" && selected ? "voucher" : "list")} disabled={!report || tab === "audit"}>
          {selected ? t("Print voucher", "طباعة القيد") : t("Print report", "طباعة التقرير")}
        </button>
        <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={() => void synchronize()} disabled={busy}>
          {t("Post locked records", "ترحيل السجلات المقفلة")}
        </button>
      </div>
    </div>
    {error && <p role="alert" className="text-status-danger">{message}</p>}
    <div role="tablist" aria-label={t("Accounting sections", "أقسام المحاسبة")} className="flex flex-wrap gap-2 border-b border-border pb-2">
      {(isAdmin ? ["journal", "ledger", "bank", "periods", "audit"] as const : ["journal", "ledger", "bank", "periods"] as const).map((value) => <button key={value} type="button" role="tab" aria-selected={tab === value}
        onClick={() => { setTab(value); setSelectedId(""); }} className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab === value ? "bg-brand-navy text-white" : "hover:bg-background"}`}>
        {value === "journal" ? t("Vouchers", "القيود") : value === "ledger" ? t("Ledger", "الأستاذ") : value === "bank" ? t("Bank Reconciliation", "التسوية البنكية") : value === "periods" ? t("Fiscal Periods", "الفترات المالية") : t("Audit log", "سجل المراجعة")}
      </button>)}
    </div>
    {tab === "bank" ? <BankReconciliationPage /> : tab === "periods" ? <FiscalPeriodsPage /> : <>
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm">{t("Company", "الشركة")}<select className={inputClass} value={scope} onChange={(event) => {
          setScope(event.target.value as DashboardScope); setShopId(""); setSelectedId("");
        }}>{visibleScopeOptions.map((value) => <option key={value} value={value}>{companyScopeName(value)}</option>)}</select></label>
        <label className="text-sm">{t("From", "من")}<input type="date" className={inputClass} value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label className="text-sm">{t("To", "إلى")}<input type="date" className={inputClass} value={to} onChange={(event) => setTo(event.target.value)} /></label>
        {tab === "audit" ? <label className="text-sm">{t("Record type", "نوع السجل")}<select className={inputClass} value={auditTable} onChange={(event) => setAuditTable(event.target.value)}>
          <option value="">{t("All records", "كل السجلات")}</option>{audit?.tables.map((table) => <option key={table} value={table}>{sourceLabel(table)}</option>)}</select></label>
          : <label className="text-sm">{t("Voucher type", "نوع القيد")}<select className={inputClass} value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="all">{t("All", "الكل")}</option><option value="original">{t("Original", "أصلي")}</option><option value="reversal">{t("Reversal", "عكس")}</option>
          </select></label>}
        {tab !== "audit" && <>
          <label className="text-sm">{t("Account", "الحساب")}<select className={inputClass} value={accountId} onChange={(event) => { setAccountId(event.target.value); setSelectedId(""); }}>
            <option value="">{t("All accounts", "كل الحسابات")}</option>{report?.accounts.map((account) => <option key={account.id} value={account.id}>{accountName(account)}</option>)}
          </select></label>
          <label className="text-sm">{t("Cost center", "مركز التكلفة")}<select className={inputClass} value={shopId} onChange={(event) => { setShopId(event.target.value); setSelectedId(""); }}>
            <option value="">{t("All shops", "كل الفروع")}</option>{report?.shops.map((shop) => <option key={shop.id} value={shop.id}>
              {shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</option>)}</select></label>
          <label className="text-sm sm:col-span-2">{t("Search", "بحث")}<input className={inputClass} value={search} maxLength={100}
            onChange={(event) => setSearch(event.target.value)} placeholder={t("Voucher or description", "رقم القيد أو الوصف")} /></label>
        </>}
      </div>
    </div>
    {report && tab !== "audit" && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[
        [t("Vouchers", "القيود"), String(report.summary.entryCount)],
        [t("Debit", "المدين"), `${money(report.summary.debit)} ${t("SAR", "ر.س")}`],
        [t("Credit", "الدائن"), `${money(report.summary.credit)} ${t("SAR", "ر.س")}`],
        [t("Awaiting posting", "بانتظار الترحيل"), String(report.pending.total)],
      ].map(([label, value]) => <article key={label} className="rounded-xl border border-border bg-surface p-4">
        <p className="text-sm text-muted">{label}</p><p className="mt-2 text-xl font-bold tabular-nums">{value}</p></article>)}
    </div>}
    {report && tab === "journal" && <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,34rem)]">
      <div className="min-w-0 overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full text-sm"><thead><tr className="border-b border-border"><th className="p-3 text-start">{t("Voucher", "القيد")}</th>
          <th className="p-3 text-start">{t("Date", "التاريخ")}</th><th className="p-3 text-start">{t("Company", "الشركة")}</th>
          <th className="p-3 text-start">{t("Source", "المصدر")}</th><th className="p-3 text-end">{t("Debit", "مدين")}</th>
          <th className="p-3 text-end">{t("Credit", "دائن")}</th><th className="p-3" /></tr></thead>
          <tbody>{report.entries.map((entry) => {
            const debit = entry.lines.reduce((sum, line) => sum + Number(line.debit), 0).toFixed(2);
            const credit = entry.lines.reduce((sum, line) => sum + Number(line.credit), 0).toFixed(2);
            return <tr key={entry.id} className={`border-b border-border ${selectedId === entry.id ? "bg-background" : ""}`}>
              <td className="p-3 font-semibold" data-print-code="">{entry.voucherNo}</td><td className="p-3 tabular-nums">{entry.entryDate.slice(0, 10)}</td>
              <td className="p-3">{companyName(entry.company)}</td><td className="p-3">{sourceLabel(entry.refTable)}{entry.isReversal && ` · ${t("Reversal", "عكس")}`}</td>
              <td className="p-3 text-end tabular-nums">{debit}</td><td className="p-3 text-end tabular-nums">{credit}</td>
              <td className="p-3"><button type="button" className={buttonClass} onClick={() => setSelectedId(entry.id)}>{t("View", "عرض")}</button></td></tr>;
          })}</tbody></table>
        {!report.entries.length && <p className="p-8 text-center text-sm text-muted">{t("No vouchers match these filters.", "لا توجد قيود تطابق المرشحات.")}</p>}
      </div>
      <aside className="rounded-xl border border-border bg-surface p-4">
        {!selected ? <p className="text-sm text-muted">{t("Select a voucher to review its entries.", "اختر قيداً لمراجعة تفاصيله.")}</p> : <>
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-bold" dir="ltr">{selected.voucherNo}</h2>
            <p className="text-sm text-muted">{companyName(selected.company)} · {selected.entryDate.slice(0, 10)}</p></div>
            <span className="rounded-full border border-border px-2 py-1 text-xs">{selected.isReversal ? t("Reversal", "عكس") : t("Original", "أصلي")}</span></div>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm"><div><dt className="text-muted">{t("Posted by", "أعده")}</dt><dd>{selected.postedByName}</dd></div>
            <div><dt className="text-muted">{t("Source", "المصدر")}</dt><dd>{sourceLabel(selected.refTable)}</dd></div></dl>
          <div className="mt-4 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b border-border">
            <th className="p-2 text-start">{t("Account", "الحساب")}</th><th className="p-2 text-end">{t("Debit", "مدين")}</th><th className="p-2 text-end">{t("Credit", "دائن")}</th></tr></thead>
            <tbody>{selected.lines.map((line) => <tr key={line.id} className="border-b border-border">
              <td className="p-2"><span>{accountName(line.account)}</span>{line.shopId && shopMap.get(line.shopId) &&
                <span className="mt-1 block text-xs text-muted">{shopMap.get(line.shopId)!.shopCode} — {ar ? shopMap.get(line.shopId)!.nameAr : shopMap.get(line.shopId)!.nameEn}</span>}</td>
              <td className="p-2 text-end tabular-nums">{line.debit}</td><td className="p-2 text-end tabular-nums">{line.credit}</td></tr>)}</tbody></table></div>
          {isAdmin && !selected.isReversal && !reversed.has(selected.id) && <details className="mt-4 rounded-lg border border-border p-3">
            <summary className="cursor-pointer font-semibold">{t("Create reversal / credit note", "إنشاء عكس / إشعار دائن")}</summary>
            <div className="mt-3 space-y-3"><label className="block text-sm">{t("Posting date", "تاريخ القيد")}<input type="date" className={inputClass} max={today()} value={reversalDate} onChange={(event) => setReversalDate(event.target.value)} /></label>
              <label className="block text-sm">{t("Reason", "السبب")}<textarea className={inputClass} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
              <button type="button" className={buttonClass} disabled={busy || !reason.trim() || !reversalDate} onClick={() => void reverse()}>{t("Post reversal", "ترحيل العكس")}</button></div>
          </details>}
        </>}
      </aside>
    </div>}
    {report && tab === "ledger" && <div className="overflow-x-auto rounded-xl border border-border bg-surface"><table className="w-full text-sm">
      <thead><tr className="border-b border-border"><th className="p-3 text-start">{t("Account", "الحساب")}</th><th className="p-3 text-start">{t("Type", "النوع")}</th>
        <th className="p-3 text-end">{t("Debit (SAR)", "مدين (ر.س)")}</th><th className="p-3 text-end">{t("Credit (SAR)", "دائن (ر.س)")}</th><th className="p-3 text-end">{t("Balance (SAR)", "الرصيد (ر.س)")}</th></tr></thead>
      <tbody>{report.ledger.map((row) => <tr key={row.id} className="border-b border-border"><td className="p-3">{accountName(row)}</td><td className="p-3">{accountType(row.accountType)}</td>
        <td className="p-3 text-end tabular-nums">{row.debit}</td><td className="p-3 text-end tabular-nums">{row.credit}</td><td className="p-3 text-end font-semibold tabular-nums">{row.balance}</td></tr>)}</tbody>
    </table>{!report.ledger.length && <p className="p-8 text-center text-sm text-muted">{t("No ledger activity matches these filters.", "لا توجد حركة تطابق المرشحات.")}</p>}</div>}
    {tab === "audit" && <div className="overflow-x-auto rounded-xl border border-border bg-surface"><table className="w-full text-sm">
      <thead><tr className="border-b border-border"><th className="p-3 text-start">{t("Time", "الوقت")}</th><th className="p-3 text-start">{t("User", "المستخدم")}</th>
        <th className="p-3 text-start">{t("Record", "السجل")}</th><th className="p-3 text-start">{t("Reference", "المرجع")}</th><th className="p-3 text-start">{t("Action", "الإجراء")}</th></tr></thead>
      <tbody>{audit?.rows.map((row) => <tr key={row.id} className="border-b border-border"><td className="p-3 tabular-nums">{new Date(row.createdAt).toLocaleString(ar ? "ar-SA" : "en-GB", { timeZone: "Asia/Riyadh" })}</td>
        <td className="p-3">{row.actor}</td><td className="p-3">{sourceLabel(row.tableName)}</td><td className="p-3 tabular-nums">{row.recordId}</td><td className="p-3">{actionLabel(row.action)}</td></tr>)}</tbody>
    </table>{audit && !audit.rows.length && <p className="p-8 text-center text-sm text-muted">{t("No audit events match these filters.", "لا توجد أحداث مراجعة تطابق المرشحات.")}</p>}</div>}
    {report && printMode === "list" && <div className="hidden print:block"><PrintLayout
      company={selectedCompany} consolidated={scope === "all"} title={tab === "ledger" ? t("General ledger", "دفتر الأستاذ العام") : t("Journal register", "سجل قيود اليومية")}
      subtitle={companyScopeName(scope)}>
      <PrintSummary items={[
        { label: t("Vouchers", "القيود"), value: String(report.summary.entryCount) },
        { label: t("Debit", "مدين"), value: `${report.summary.debit} ${t("SAR", "ر.س")}` },
        { label: t("Credit", "دائن"), value: `${report.summary.credit} ${t("SAR", "ر.س")}` },
      ]} />
      {tab === "ledger" ? <table><thead><tr><th>{t("Account", "الحساب")}</th><th>{t("Type", "النوع")}</th>
        <th data-print-numeric="">{t("Debit", "مدين")}</th><th data-print-numeric="">{t("Credit", "دائن")}</th><th data-print-numeric="">{t("Balance", "الرصيد")}</th></tr></thead>
        <tbody>{report.ledger.map((row) => <tr key={row.id}><td>{accountName(row)}</td><td>{accountType(row.accountType)}</td>
          <td data-print-numeric="">{row.debit}</td><td data-print-numeric="">{row.credit}</td><td data-print-numeric="">{row.balance}</td></tr>)}</tbody></table>
        : <table><thead><tr><th>{t("Voucher", "القيد")}</th><th>{t("Date", "التاريخ")}</th><th>{t("Company", "الشركة")}</th><th>{t("Source", "المصدر")}</th></tr></thead>
          <tbody>{report.entries.map((entry) => <tr key={entry.id}><td>{entry.voucherNo}</td><td>{entry.entryDate.slice(0, 10)}</td><td>{companyName(entry.company)}</td>
            <td>{sourceLabel(entry.refTable)}{entry.isReversal ? ` · ${t("Reversal", "عكس")}` : ""}</td></tr>)}</tbody></table>}
    </PrintLayout></div>}
    {selected && printMode === "voucher" && <div className="hidden print:block"><PrintLayout company={selected.company} title={selected.isReversal ? t("Reversal voucher", "قيد عكس") : t("Journal voucher", "قيد يومية")}
      reference={selected.voucherNo} subtitle={`${companyName(selected.company)} · ${selected.entryDate.slice(0, 10)}`}>
      <PrintSummary items={[
        { label: t("Posted by", "أعده"), value: selected.postedByName },
        { label: t("Source", "المصدر"), value: sourceLabel(selected.refTable) },
        { label: t("Status", "الحالة"), value: selected.isReversal ? t("Reversal", "عكس") : t("Locked", "مقفل") },
      ]} />
      <table><thead><tr><th>{t("Account", "الحساب")}</th><th>{t("Cost center", "مركز التكلفة")}</th>
        <th data-print-numeric="">{t("Debit (SAR)", "مدين (ر.س)")}</th><th data-print-numeric="">{t("Credit (SAR)", "دائن (ر.س)")}</th></tr></thead>
        <tbody>{selected.lines.map((line) => <tr key={line.id}><td>{accountName(line.account)}</td><td>{line.shopId ? shopMap.get(line.shopId)?.shopCode ?? "—" : t("Head office", "المكتب الرئيسي")}</td>
          <td data-print-numeric="">{line.debit}</td><td data-print-numeric="">{line.credit}</td></tr>)}</tbody></table>
    </PrintLayout></div>}
    </>}
  </section>;
}
