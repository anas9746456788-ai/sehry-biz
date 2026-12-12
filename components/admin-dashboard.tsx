"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import type { AdminDashboard as DashboardData, DashboardScope } from "@/lib/dashboard-types";
import { exportToPdf, exportToXlsx } from "@/lib/exports";

function formatSar(value: string, ar: boolean): string {
  const negative = value.startsWith("-");
  const [whole, fraction = "00"] = (negative ? value.slice(1) : value).split(".");
  const locale = ar ? "ar-SA" : "en-US";
  const integer = new Intl.NumberFormat(locale).format(BigInt(whole));
  const decimals = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2, useGrouping: false }).format(Number(fraction));
  return `${negative ? "-" : ""}${integer}${ar ? "٫" : "."}${decimals} ${ar ? "ر.س" : "SAR"}`;
}

export function AdminDashboard() {
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [scope, setScope] = useState<DashboardScope>("all");
  const [data, setData] = useState<DashboardData | null>(null);
  const [companies, setCompanies] = useState<DashboardData["companies"]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/dashboard/admin?scope=${scope}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          const body: { error?: string } = await response.json();
          throw new Error(body.error ?? "SERVER_ERROR");
        }
        return response.json() as Promise<DashboardData>;
      }).then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setCompanies(result.companies);
      }).catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          console.error("Could not load admin dashboard:", cause);
          setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
        }
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [scope]);

  function chooseScope(next: DashboardScope) {
    if (next === scope) return;
    setLoading(true); setError(""); setData(null); setScope(next);
  }
  const companyFor = (slot: number) => companies.find((company) => company.companySlot === slot);
  const selectedCompany = scope === "all" ? undefined : companyFor(scope === "slot1" ? 1 : 2);
  const scopeName = scope === "all" ? t("All / Consolidated", "الكل / موحد")
    : `${t("VAT ID", "الرقم الضريبي")} ${scope === "slot1" ? 1 : 2}${selectedCompany ? ` — ${ar ? selectedCompany.nameAr : selectedCompany.nameEn}` : ` — ${t("Not configured", "غير مُعد")}`}`;
  const expiryItems = data ? [
    { key: "EXPIRED", label: t("Expired", "منتهي"), count: data.expiry.red, color: "text-status-danger border-status-danger" },
    { key: "URGENT", label: t("0–3 Days", "٠–٣ أيام"), count: data.expiry.orange, color: "text-status-expiry-orange border-status-expiry-orange" },
    { key: "UPCOMING", label: t("4–15 Days", "٤–١٥ يومًا"), count: data.expiry.yellow, color: "text-status-expiry-yellow border-status-expiry-yellow" },
    { key: "VALID", label: t("Valid (>15 Days)", "ساري (أكثر من ١٥ يومًا)"), count: data.expiry.green, color: "text-status-success border-status-success" },
  ] : [];
  const metrics = data ? [
    { label: t("Active shops", "الفروع النشطة"), value: String(data.counts.activeShops), detail: `${t("Total shops", "إجمالي الفروع")}: ${data.counts.totalShops}` },
    { label: t("Active employees", "الموظفون النشطون"), value: String(data.counts.activeEmployees), detail: "" },
    { label: t("Pending approvals", "طلبات بانتظار الموافقة"), value: String(data.counts.pendingApprovals), detail: "", highlight: data.counts.pendingApprovals > 0,
      href: `/employees?approvalStatus=PENDING_ADMIN_APPROVAL${scope === "all" ? "" : `&scope=${scope === "slot1" ? "1" : "2"}`}` },
    { label: t("This month POS sales", "مبيعات نقاط البيع هذا الشهر"), value: formatSar(data.totals.month.sales, ar), detail: `${t("Today", "اليوم")}: ${formatSar(data.totals.today.sales, ar)}` },
    { label: t("This month purchase bills", "فواتير المشتريات هذا الشهر"), value: formatSar(data.totals.month.bills, ar), detail: `${t("Today", "اليوم")}: ${formatSar(data.totals.today.bills, ar)}` },
    { label: t("This month expenses", "المصروفات هذا الشهر"), value: formatSar(data.totals.month.expenses, ar), detail: `${t("Today", "اليوم")}: ${formatSar(data.totals.today.expenses, ar)}` },
    { label: t("Partner payouts this month", "مدفوعات الشركاء هذا الشهر"), value: formatSar(data.totals.month.partnerPayouts, ar), detail: `${t("Today", "اليوم")}: ${formatSar(data.totals.today.partnerPayouts, ar)}`, href: "/partners" },
    { label: t("Partner receipts this month", "مقبوضات الشركاء هذا الشهر"), value: formatSar(data.totals.month.partnerReceipts, ar), detail: `${t("Today", "اليوم")}: ${formatSar(data.totals.today.partnerReceipts, ar)}`, href: "/partners" },
    { label: t("Outstanding advances", "السلف المتبقية"), value: formatSar(data.staff.advanceBalance, ar), detail: "", href: "/staff-ledger" },
    { label: t("Leave days this month", "أيام الإجازة هذا الشهر"), value: String(data.staff.leaveDaysThisMonth), detail: "", href: "/staff-ledger" },
  ] : [];
  const reportRows = data ? [
    { label: t("Scope", "النطاق"), value: scopeName },
    { label: t("As of (Saudi Arabia)", "بتاريخ (السعودية)"), value: data.asOfDate },
    ...metrics.flatMap((metric) => [
      { label: metric.label, value: metric.value },
      ...(metric.detail ? [{ label: `${metric.label} — ${t("Detail", "تفاصيل")}`, value: metric.detail }] : []),
    ]),
    ...expiryItems.map((item) => ({ label: item.label, value: String(item.count) })),
    ...data.recentShops.map((shop) => ({
      label: t("Recent shop", "فرع حديث"), value: `${shop.shopCode} — ${ar ? shop.nameAr : shop.nameEn} — VAT ${shop.company.companySlot}`,
    })),
  ] : [];

  function print() {
    try { setError(""); exportToPdf(); }
    catch (cause) { console.error("Could not print dashboard:", cause); setError("EXPORT_FAILED"); }
  }
  async function excel() {
    try {
      setError("");
      await exportToXlsx({
        fileName: `dashboard-${scope}`, sheetName: "Dashboard",
        columns: [{ key: "label", header: t("Metric", "المؤشر"), width: 40 }, { key: "value", header: t("Value", "القيمة"), width: 48 }],
        rows: reportRows,
      });
    } catch (cause) { console.error("Could not export dashboard:", cause); setError("EXPORT_FAILED"); }
  }
  const errorMessage = error === "INVALID_COMPANY_CONFIGURATION"
    ? t("Stored VAT company slots are invalid. Correct the company configuration.", "أرقام الشركات الضريبية المخزنة غير صالحة. صحح إعداد الشركات.")
    : error === "EXPORT_FAILED" ? t("Could not export the dashboard.", "تعذر تصدير لوحة المعلومات.")
      : t("Could not load the dashboard. Reload the page.", "تعذر تحميل لوحة المعلومات. أعد تحميل الصفحة.");

  return <section>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">{t("Admin central dashboard", "لوحة الإدارة المركزية")}</h1>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass} onClick={print} disabled={!data || loading}>{t("Print A4 / PDF", "طباعة A4 / PDF")}</button>
        <button type="button" className={buttonClass} onClick={() => void excel()} disabled={!data || loading}>{t("Export Excel", "تصدير Excel")}</button>
      </div>
    </div>
    <div role="group" aria-label={t("VAT company scope", "نطاق الشركة الضريبية")} className="mb-5 flex flex-wrap gap-2 rounded-xl border border-brand-gold/40 bg-brand-navy p-2">
      {(["all", "slot1", "slot2"] as const).map((value) => {
        const slot = value === "slot1" ? 1 : 2;
        const company = value === "all" ? undefined : companyFor(slot);
        const label = value === "all" ? t("All / Consolidated", "الكل / موحد")
          : `${t("VAT ID", "الرقم الضريبي")} ${slot} (${company ? (ar ? company.nameAr : company.nameEn) : t("Not configured", "غير مُعد")})`;
        return <button key={value} type="button" aria-pressed={scope === value} onClick={() => chooseScope(value)}
          className={`rounded-lg px-4 py-2 text-sm font-semibold ${scope === value ? "bg-brand-gold text-brand-navy" : "text-white hover:bg-brand-navy-hover"}`}>
          {label}
        </button>;
      })}
    </div>
    {error && <p role="alert" className="mb-4 text-status-danger">{errorMessage}</p>}
    {loading && <p className="mb-4 text-muted">{t("Loading dashboard...", "جارٍ تحميل لوحة المعلومات...")}</p>}
    {data && !loading && <>
      <p className="mb-4 text-sm text-muted">{scopeName} · {t("As of", "بتاريخ")} {data.asOfDate} · {t("Saudi Arabia", "السعودية")}</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{metrics.map((metric) => <article key={metric.label}
        className={`rounded-xl border bg-surface p-4 ${metric.highlight ? "border-brand-gold" : "border-border"}`}>
        <h2 className="text-sm text-muted">{metric.href ? <Link className="underline hover:text-brand-gold" href={metric.href}>{metric.label}</Link> : metric.label}</h2>
        <p className={`mt-2 text-2xl font-bold ${metric.highlight ? "text-status-warning" : ""}`}>{metric.href ? <Link href={metric.href}>{metric.value}</Link> : metric.value}</p>
        {metric.detail && <p className="mt-1 text-sm text-muted">{metric.detail}</p>}
      </article>)}</div>
      <article className="mt-4 rounded-xl border border-border bg-surface p-4">
        <h2 className="text-lg font-semibold">{t("Document expiry summary", "ملخص انتهاء الوثائق")}</h2>
        <p className="mt-1 text-sm text-muted">{t("Counts are per document.", "الأعداد حسب الوثائق.")}</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{expiryItems.map((item) =>
          <Link href={`/alerts?severity=${item.key}&scope=${scope}`} key={item.key} className={`rounded-lg border p-3 hover:bg-background ${item.color}`}>
            <p className="text-sm font-semibold">{item.label}</p><p className="mt-1 text-xl font-bold">{item.count}</p>
          </Link>)}</div>
      </article>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <article className="rounded-xl border border-border bg-surface p-4">
          <h2 className="text-lg font-semibold">{t("Recent shops", "الفروع الحديثة")}</h2>
          {data.recentShops.length ? <ul className="mt-2 divide-y divide-border">{data.recentShops.map((shop) =>
            <li key={shop.id} className="py-2"><Link className="hover:text-brand-gold" href={`/shops/${shop.id}`}>
              {shop.shopCode} — {ar ? shop.nameAr : shop.nameEn} · VAT {shop.company.companySlot}
            </Link></li>)}</ul> : <p className="mt-2 text-sm text-muted">{t("No shops in this scope.", "لا توجد فروع في هذا النطاق.")}</p>}
        </article>
        <article className="rounded-xl border border-border bg-surface p-4">
          <h2 className="text-lg font-semibold">{t("Quick actions", "إجراءات سريعة")}</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href="/companies" className={buttonClass}>{t("Companies", "الشركات")}</Link>
            <Link href="/shops" className={buttonClass}>{t("Shops", "الفروع")}</Link>
            <Link href="/users" className={buttonClass}>{t("Users", "المستخدمون")}</Link>
            <Link href="/settings/lookups" className={buttonClass}>{t("Settings", "الإعدادات")}</Link>
          </div>
        </article>
      </div>
      <div className="print-only"><PrintLayout title={`${t("Dashboard executive summary", "الملخص التنفيذي للوحة المعلومات")} — ${scopeName}`} company={selectedCompany}>
        <dl>{reportRows.map((row, index) => <div key={`${row.label}-${index}`} className="mb-2 flex justify-between gap-4 border-b pb-2">
          <dt className="font-bold">{row.label}</dt><dd className="text-end">{row.value}</dd>
        </div>)}</dl>
      </PrintLayout></div>
    </>}
  </section>;
}
