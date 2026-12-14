"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass, responseError } from "@/components/company-shared";
import type { Company } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import { exportToPdf } from "@/lib/exports";
import { cardTypes } from "@/lib/lookup-types";
import type { LookupRow, LookupType } from "@/lib/lookup-types";
import { CompaniesPage } from "@/components/companies-page";
import { UsersPage } from "@/components/users-page";
import { SalesChannelsPage } from "@/components/sales-channels-page";
import { BankAccountsSettings } from "@/components/bank-accounts-settings";
import { AlertsApprovalsSettings } from "@/components/alerts-approvals-settings";
import { CustomFieldsSettings } from "@/components/custom-fields-settings";
import { DataImportPage } from "@/components/data-import-page";
import { PayrollWpsSettings } from "@/components/payroll-wps-settings";

type SettingsSection = LookupType | "companies" | "users" | "sales-channels" | "bank-accounts" | "alerts-approvals" | "custom-fields" | "data-import" | "payroll-wps";

const labels: Record<LookupType, [string, string]> = {
  "shop-categories": ["Shop Categories", "تصنيفات الفروع"],
  "expense-categories": ["Expense Categories", "تصنيفات المصروفات"],
  "job-positions": ["Job Positions", "المسميات الوظيفية"],
  departments: ["Departments", "الأقسام"],
  banks: ["Banks", "البنوك"],
  nationalities: ["Nationalities", "الجنسيات"],
  "card-mdr-rates": ["Card MDR Rates", "نسب عمولات البطاقات"],
  "chart-of-accounts": ["Chart of Accounts (COA)", "دليل الحسابات"],
};

const messages: Record<string, [string, string]> = {
  INVALID_INPUT: ["Please check the required fields and their lengths.", "يرجى التحقق من الحقول المطلوبة وأطوالها."],
  INVALID_REFERENCE: ["Please select an existing account or company.", "يرجى اختيار حساب أو شركة موجودة."],
  INVALID_CARD_TYPE: ["Please select a valid card type.", "يرجى اختيار نوع بطاقة صالح."],
  INVALID_PERCENT: ["Percentages must be between 0 and 100 with the permitted decimal places.", "يجب أن تكون النسب بين 0 و100 وبعدد المنازل العشرية المسموح."],
  INVALID_DATE: ["Please enter a valid date.", "يرجى إدخال تاريخ صحيح."],
  DUPLICATE_LOOKUP: ["A record with this unique value already exists.", "يوجد سجل بهذه القيمة الفريدة بالفعل."],
  LOOKUP_IN_USE: ["This record is referenced and cannot be deleted. Deactivate it if available.", "هذا السجل مستخدم ولا يمكن حذفه. عطّله إن أمكن."],
  CONCURRENT_UPDATE: ["Another update occurred. Reload and try again.", "حدث تحديث آخر. أعد التحميل وحاول مجددًا."],
  NOT_FOUND: ["This record no longer exists.", "هذا السجل لم يعد موجودًا."],
  SERVER_ERROR: ["The request failed. Please try again.", "فشل الطلب. حاول مرة أخرى."],
};

type FormValues = Record<string, string | boolean>;
type Column = { key: string; en: string; ar: string };
const nameColumns: Column[] = [{ key: "nameEn", en: "English name", ar: "الاسم بالإنجليزية" }, { key: "nameAr", en: "Arabic name", ar: "الاسم بالعربية" }];
const statusColumn: Column = { key: "status", en: "Status", ar: "الحالة" };

function columns(type: LookupType): Column[] {
  switch (type) {
    case "shop-categories":
    case "job-positions":
    case "departments": return [...nameColumns, statusColumn];
    case "expense-categories": return [...nameColumns, { key: "account", en: "COA account", ar: "حساب دليل الحسابات" }, statusColumn];
    case "banks": return [...nameColumns, { key: "wpsBankCode", en: "WPS bank code", ar: "رمز البنك لحماية الأجور" }];
    case "nationalities": return [...nameColumns, { key: "isoCode", en: "ISO code", ar: "رمز ISO" }];
    case "card-mdr-rates": return [
      { key: "company", en: "VAT company", ar: "الشركة الضريبية" },
      { key: "cardType", en: "Card type", ar: "نوع البطاقة" },
      { key: "defaultRatePct", en: "MDR rate %", ar: "نسبة العمولة %" },
      { key: "vatPct", en: "VAT %", ar: "ضريبة القيمة المضافة %" },
      { key: "effectiveFrom", en: "Effective from", ar: "ساري من" },
    ];
    case "chart-of-accounts": return [
      { key: "accountCode", en: "Account code", ar: "رمز الحساب" }, ...nameColumns,
      { key: "accountType", en: "Account type", ar: "نوع الحساب" },
      { key: "system", en: "System account", ar: "حساب النظام" }, statusColumn,
    ];
  }
}

function displayRow(row: LookupRow, ar: boolean): Record<string, string> {
  return {
    nameEn: row.nameEn ?? "", nameAr: row.nameAr ?? "",
    status: row.isActive ? (ar ? "نشط" : "Active") : (ar ? "غير نشط" : "Inactive"),
    account: row.coaAccount ? `${row.coaAccount.accountCode} — ${ar ? row.coaAccount.nameAr : row.coaAccount.nameEn}` : "",
    wpsBankCode: row.wpsBankCode ?? "", isoCode: row.isoCode ?? "",
    company: row.company ? (ar ? row.company.nameAr : row.company.nameEn) : "",
    cardType: row.cardType ?? "", defaultRatePct: row.defaultRatePct ?? "", vatPct: row.vatPct ?? "",
    effectiveFrom: row.effectiveFrom?.slice(0, 10) ?? "", accountCode: row.accountCode ?? "",
    accountType: row.accountType ?? "", system: row.isSystemAccount ? (ar ? "نعم" : "Yes") : (ar ? "لا" : "No"),
  };
}

function initialValues(row?: LookupRow): FormValues {
  return {
    nameEn: row?.nameEn ?? "", nameAr: row?.nameAr ?? "", isActive: row?.isActive ?? true,
    wpsBankCode: row?.wpsBankCode ?? "", isoCode: row?.isoCode ?? "",
    coaAccountId: row?.coaAccountId ?? "", companyId: row?.companyId ?? "",
    cardType: row?.cardType ?? "MADA", defaultRatePct: row?.defaultRatePct ?? "",
    vatPct: row?.vatPct ?? "15.00", effectiveFrom: row?.effectiveFrom?.slice(0, 10) ?? "",
  };
}

async function fetchLookups(type: LookupType, signal?: AbortSignal): Promise<[LookupRow[], LookupRow[], Company[]]> {
  const responses = await Promise.all([
    fetch(`/api/lookups/${type}`, { cache: "no-store", signal }),
    fetch("/api/lookups/chart-of-accounts", { cache: "no-store", signal }),
    fetch("/api/companies", { cache: "no-store", signal }),
  ]);
  for (const response of responses) if (!response.ok) throw new Error(await responseError(response));
  return Promise.all([responses[0].json(), responses[1].json(), responses[2].json()]);
}

export function LookupsPage({ currentUserId, initialSection, initialEmployeeId }: {
  currentUserId: string; initialSection: "companies" | "users"; initialEmployeeId?: string;
}) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [type, setType] = useState<LookupType>("shop-categories");
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [pendingEmployeeId, setPendingEmployeeId] = useState(initialEmployeeId);
  const [rows, setRows] = useState<LookupRow[]>([]);
  const [accounts, setAccounts] = useState<LookupRow[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [filter, setFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<LookupRow | "new" | null>(null);
  const [form, setForm] = useState<FormValues>({});

  useEffect(() => {
    const controller = new AbortController();
    fetchLookups(type, controller.signal).then(([nextRows, nextAccounts, nextCompanies]) => {
      if (controller.signal.aborted) return;
      setRows(nextRows);
      setAccounts(nextAccounts);
      setCompanies(nextCompanies);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [type]);

  const reportRows = useMemo(() => rows.filter((row) => {
    if (type === "card-mdr-rates" && companyFilter && row.companyId !== companyFilter) return false;
    return Object.values(displayRow(row, ar)).some((value) => value.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
  }).map((row) => ({ row, values: displayRow(row, ar) })), [rows, type, companyFilter, filter, ar]);
  const reportColumns = columns(type);
  const title = labels[type][ar ? 1 : 0];
  const selectedCompany = type === "card-mdr-rates" && companyFilter ? companies.find((company) => company.id === companyFilter) : undefined;

  function beginEdit(row?: LookupRow) {
    setForm(initialValues(row));
    setEditing(row ?? "new");
    setError("");
  }

  async function mutate(method: "POST" | "PATCH" | "DELETE", id?: string, data?: FormValues) {
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/lookups/${type}${id ? `/${id}` : ""}`, {
        method, headers: data ? { "Content-Type": "application/json" } : undefined,
        body: data ? JSON.stringify(data) : undefined,
      });
      if (!response.ok) throw new Error(await responseError(response));
      setEditing(null);
      setLoading(true);
      const [nextRows, nextAccounts, nextCompanies] = await fetchLookups(type);
      setRows(nextRows);
      setAccounts(nextAccounts);
      setCompanies(nextCompanies);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
    } finally {
      setLoading(false);
      setSaving(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void mutate(editing === "new" ? "POST" : "PATCH", editing && editing !== "new" ? editing.id : undefined, form);
  }

  async function exportExcel() {
    try {
      const { exportToXlsx } = await import("@/lib/exports");
      await exportToXlsx({
        fileName: type, sheetName: "Lookups",
        columns: reportColumns.map((column) => ({ key: column.key, header: ar ? column.ar : column.en, width: 25 })),
        rows: reportRows.map(({ values }) => values),
      });
    } catch (cause) {
      console.error("Lookup export failed:", cause);
      setError("SERVER_ERROR");
    }
  }

  const field = (key: string, en: string, arabic: string, options?: { required?: boolean; max?: number; inputType?: string; step?: string; min?: string; maxValue?: string }) => (
    <label className="block text-sm font-medium">
      {t(en, arabic)}
      <input className={inputClass} type={options?.inputType ?? "text"} required={options?.required} maxLength={options?.max}
        step={options?.step} min={options?.min} max={options?.maxValue} value={String(form[key] ?? "")}
        onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
    </label>
  );
  const errorText = (messages[error] ?? messages.SERVER_ERROR)[ar ? 1 : 0];
  const groups: { en: string; ar: string; items: SettingsSection[]; icon: string }[] = [
    { en: "Organization", ar: "المؤسسة", items: ["companies", "users", "shop-categories"], icon: "M4 21V4h10v17M14 9h6v12M2 21h20" },
    { en: "Finance & POS", ar: "المالية ونقاط البيع", items: ["sales-channels", "bank-accounts", "alerts-approvals", "custom-fields", "data-import", "payroll-wps", "card-mdr-rates", "banks", "expense-categories", "chart-of-accounts"], icon: "M3 6h18v13H3zM3 10h18M7 15h4" },
    { en: "HR & People", ar: "الموارد البشرية", items: ["nationalities", "job-positions", "departments"], icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2" },
  ];
  const sectionName = (item: SettingsSection) => item === "companies" ? t("Companies", "الشركات") : item === "users" ? t("Users", "المستخدمون") : item === "sales-channels" ? t("Sales Channels", "قنوات المبيعات") : item === "bank-accounts" ? t("Bank Accounts", "الحسابات البنكية") : item === "alerts-approvals" ? t("Alerts & Approvals", "تنبيهات وموافقات") : item === "custom-fields" ? t("Custom Fields", "حقول مخصصة") : item === "data-import" ? t("Data Import", "استيراد البيانات") : item === "payroll-wps" ? t("Payroll & WPS Config", "إعداد الرواتب وحماية الأجور") : labels[item][ar ? 1 : 0];
  function selectSection(item: SettingsSection) {
    if (item !== "users") setPendingEmployeeId(undefined);
    setSection(item);
    if (item !== "companies" && item !== "users" && item !== "sales-channels" && item !== "bank-accounts" && item !== "alerts-approvals" && item !== "custom-fields" && item !== "data-import" && item !== "payroll-wps" && item !== type) { setRows([]); setLoading(true); setError(""); setType(item); }
    setFilter(""); setCompanyFilter(""); setEditing(null);
  }

  return (
    <section>
      <h1 className="text-2xl font-bold">{t("Settings", "الإعدادات")}</h1>
      <label className="mt-4 block md:hidden"><span className="sr-only">{t("Settings section", "قسم الإعدادات")}</span>
        <select className={inputClass} value={section} disabled={saving} onChange={(event) => selectSection(event.target.value as SettingsSection)}>
          {groups.map((group) => <optgroup key={group.en} label={ar ? group.ar : group.en}>{group.items.map((item) => <option key={item} value={item}>{sectionName(item)}</option>)}</optgroup>)}
        </select>
      </label>
      <div className="mt-6 grid gap-5 md:grid-cols-[15rem_minmax(0,1fr)]">
        <nav aria-label={t("Settings sections", "أقسام الإعدادات")} className="hidden rounded-xl border border-border bg-surface p-3 md:block">
          {groups.map((group) => <div key={group.en} className="mb-4 last:mb-0"><h2 className="px-3 py-2 text-xs font-semibold uppercase text-muted">{ar ? group.ar : group.en}</h2>
            {group.items.map((item) => <button key={item} type="button" disabled={saving} aria-current={section === item ? "page" : undefined} onClick={() => selectSection(item)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-start text-sm ${section === item ? "bg-brand-navy text-brand-gold-highlight" : "hover:bg-background"}`}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-5 shrink-0"><path d={group.icon} /></svg>{sectionName(item)}
            </button>)}</div>)}
        </nav>
        <div className="min-w-0">
        {section === "companies" ? <CompaniesPage /> : section === "users" ? <UsersPage currentUserId={currentUserId} initialEmployeeId={pendingEmployeeId} /> : section === "sales-channels" ? <SalesChannelsPage /> : section === "bank-accounts" ? <BankAccountsSettings /> : section === "alerts-approvals" ? <AlertsApprovalsSettings /> : section === "custom-fields" ? <CustomFieldsSettings /> : section === "data-import" ? <DataImportPage /> : section === "payroll-wps" ? <PayrollWpsSettings /> : <>
        <div className="flex flex-wrap items-center justify-end gap-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={() => exportToPdf()}>{t("Print A4", "طباعة A4")}</button>
          <button type="button" className={buttonClass} onClick={() => void exportExcel()}>{t("Export Excel", "تصدير Excel")}</button>
        </div>
      </div>
      <div className="mt-6 rounded-xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-xl font-semibold">{title}</h2>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">{t("Search", "بحث")}
              <input className={inputClass} value={filter} onChange={(event) => setFilter(event.target.value)} />
            </label>
            {type === "card-mdr-rates" && <label className="text-sm">{t("VAT company", "الشركة الضريبية")}
              <select className={inputClass} value={companyFilter} onChange={(event) => setCompanyFilter(event.target.value)}>
                <option value="">{t("All", "الكل")}</option>
                {companies.map((company) => <option key={company.id} value={company.id}>{ar ? company.nameAr : company.nameEn}</option>)}
              </select>
            </label>}
            {type !== "chart-of-accounts" && <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`}
              onClick={() => beginEdit()} disabled={loading || (type === "card-mdr-rates" && companies.length === 0)}>
              {t("Add new", "إضافة جديد")}
            </button>}
          </div>
        </div>
        {error && <p role="alert" className="mt-4 text-status-danger">{errorText}</p>}
        {type === "card-mdr-rates" && !loading && companies.length === 0 && <p className="mt-4 text-muted">{t("Configure a VAT company before adding card rates.", "أضف شركة ضريبية قبل إضافة نسب البطاقات.")}</p>}
        {loading ? <p className="mt-4">{t("Loading…", "جارٍ التحميل…")}</p> : <div className="mt-4 overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead><tr className="border-b border-border">{reportColumns.map((column) => <th className="px-2 py-3 text-start" key={column.key}>{ar ? column.ar : column.en}</th>)}
              {type !== "chart-of-accounts" && <th className="px-2 py-3 text-start">{t("Actions", "الإجراءات")}</th>}
            </tr></thead>
            <tbody>{reportRows.map(({ row, values }) => <tr key={row.id} className="border-b border-border">
              {reportColumns.map((column) => <td className="px-2 py-3" key={column.key}>{values[column.key] || "—"}</td>)}
              {type !== "chart-of-accounts" && <td className="px-2 py-3"><div className="flex flex-wrap gap-2">
                <button type="button" className={buttonClass} disabled={saving} onClick={() => beginEdit(row)}>{t("Edit", "تعديل")}</button>
                {row.isActive !== undefined && <button type="button" className={buttonClass} disabled={saving}
                  onClick={() => void mutate("PATCH", row.id, { isActive: !row.isActive })}>{row.isActive ? t("Deactivate", "تعطيل") : t("Activate", "تفعيل")}</button>}
                <button type="button" className={buttonClass} disabled={saving} onClick={() => {
                  if (window.confirm(t("Delete this record? This cannot be undone.", "حذف هذا السجل؟ لا يمكن التراجع عن ذلك."))) void mutate("DELETE", row.id);
                }}>{t("Delete", "حذف")}</button>
              </div></td>}
            </tr>)}</tbody>
          </table>
          {reportRows.length === 0 && <p className="py-4 text-muted">{t("No records found.", "لا توجد سجلات.")}</p>}
        </div>}
      </div>
      {editing && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
        <div role="dialog" aria-modal="true" aria-labelledby="lookup-form-title" className="max-h-full w-full max-w-xl overflow-y-auto rounded-xl border border-border bg-surface p-6 text-foreground">
          <h2 id="lookup-form-title" className="text-xl font-bold">{editing === "new" ? t("Add new", "إضافة جديد") : t("Edit", "تعديل")} — {title}</h2>
          {error && <p role="alert" className="mt-3 text-status-danger">{errorText}</p>}
          <form onSubmit={submit} className="mt-4 space-y-4">
            {type !== "card-mdr-rates" && <>
              {field("nameEn", "English name", "الاسم بالإنجليزية", { required: true, max: type === "banks" ? 150 : type === "expense-categories" ? 120 : 100 })}
              {field("nameAr", "Arabic name", "الاسم بالعربية", { required: true, max: type === "banks" ? 150 : type === "expense-categories" ? 120 : 100 })}
            </>}
            {type === "banks" && field("wpsBankCode", "WPS bank code", "رمز البنك لحماية الأجور", { max: 20 })}
            {type === "nationalities" && field("isoCode", "ISO code", "رمز ISO", { max: 5 })}
            {type === "expense-categories" && <label className="block text-sm">{t("COA account", "حساب دليل الحسابات")}
              <select required className={inputClass} value={String(form.coaAccountId)} onChange={(event) => setForm({ ...form, coaAccountId: event.target.value })}>
                <option value="">{t("Select account", "اختر الحساب")}</option>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.accountCode} — {ar ? account.nameAr : account.nameEn}{account.isActive ? "" : t(" (inactive)", " (غير نشط)")}</option>)}
              </select>
            </label>}
            {type === "card-mdr-rates" && <>
              <label className="block text-sm">{t("VAT company", "الشركة الضريبية")}
                <select required className={inputClass} value={String(form.companyId)} onChange={(event) => setForm({ ...form, companyId: event.target.value })}>
                  <option value="">{t("Select company", "اختر الشركة")}</option>
                  {companies.map((company) => <option key={company.id} value={company.id}>{ar ? company.nameAr : company.nameEn}</option>)}
                </select>
              </label>
              <label className="block text-sm">{t("Card type", "نوع البطاقة")}
                <select className={inputClass} value={String(form.cardType)} onChange={(event) => setForm({ ...form, cardType: event.target.value })}>
                  {cardTypes.map((card) => <option key={card} value={card}>{card}</option>)}
                </select>
              </label>
              {field("defaultRatePct", "MDR rate % (up to 3 decimals)", "نسبة العمولة % (حتى 3 منازل عشرية)", { inputType: "number", min: "0", maxValue: "100", step: "0.001", required: true })}
              {field("vatPct", "VAT % (up to 2 decimals)", "الضريبة % (حتى منزلتين عشريتين)", { inputType: "number", min: "0", maxValue: "100", step: "0.01", required: true })}
              {field("effectiveFrom", "Effective from", "ساري من", { inputType: "date", required: true })}
            </>}
            {["shop-categories", "expense-categories", "job-positions", "departments"].includes(type) && <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={Boolean(form.isActive)} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} />
              {t("Active", "نشط")}
            </label>}
            <div className="flex gap-2">
              <button type="submit" className={`${buttonClass} bg-brand-gold text-brand-navy`} disabled={saving}>{saving ? t("Saving…", "جارٍ الحفظ…") : t("Save", "حفظ")}</button>
              <button type="button" className={buttonClass} disabled={saving} onClick={() => { setEditing(null); setError(""); }}>{t("Cancel", "إلغاء")}</button>
            </div>
          </form>
        </div>
      </div>}
      <div className="print-only"><PrintLayout title={title} company={selectedCompany}>
        <table className="w-full text-sm"><thead><tr>{reportColumns.map((column) => <th className="border-b px-2 py-2 text-start" key={column.key}>{ar ? column.ar : column.en}</th>)}</tr></thead>
          <tbody>{reportRows.map(({ row, values }) => <tr key={row.id}>{reportColumns.map((column) => <td className="border-b px-2 py-2" key={column.key}>{values[column.key] || "—"}</td>)}</tr>)}</tbody>
        </table>
      </PrintLayout></div>
      </>}
        </div>
      </div>
    </section>
  );
}
