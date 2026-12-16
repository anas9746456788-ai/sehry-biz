"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { useCompanyLabels } from "@/components/company-labels";
import type { AdminDashboard as DashboardData, DashboardScope } from "@/lib/dashboard-types";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { PrintLayout, PrintSummary } from "@/components/print-layout";

function formatSar(value: string, ar: boolean): string {
  const negative = value.startsWith("-");
  const [whole, fraction = "00"] = (negative ? value.slice(1) : value).split(".");
  const locale = ar ? "ar-SA" : "en-US";
  const integer = new Intl.NumberFormat(locale).format(BigInt(whole));
  const decimals = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2, useGrouping: false }).format(Number(fraction));
  return `${negative ? "-" : ""}${integer}${ar ? "٫" : "."}${decimals} ${ar ? "ر.س" : "SAR"}`;
}

function addMoney(a: string, b: string): string {
  const cents = BigInt(a.replace(".", "")) + BigInt(b.replace(".", ""));
  const absolute = cents < BigInt(0) ? -cents : cents;
  return `${cents < BigInt(0) ? "-" : ""}${absolute / BigInt(100)}.${String(absolute % BigInt(100)).padStart(2, "0")}`;
}

const card = "rounded-2xl border border-border bg-surface shadow-sm";
const iconPaths = [
  "M4 19V9m5 10V5m5 14v-7m5 7V3",
  "M4 7h16v12H4z M4 10h16 M14 15h3",
  "M5 4h14v16H5z M8 8h8 M8 12h3 M14 12h2 M8 16h8",
  "M4 20v-8l8-5 8 5v8 M8 20v-5h8v5 M12 7V3",
] as const;

export function AdminDashboard() {
  const { nameForSlot, lockedScope, scopeOptions } = useCompanyLabels();
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [scopeState, setScope] = useState<DashboardScope>("all");
  const scope = lockedScope ?? scopeState;
  const [data, setData] = useState<DashboardData | null>(null);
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
        if (!controller.signal.aborted) setData(result);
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
  const date = data?.asOfDate ? new Date(`${data.asOfDate}T12:00:00Z`) : new Date();
  const dateLabel = new Intl.DateTimeFormat(ar ? "ar-SA" : "en-GB", {
    timeZone: "Asia/Riyadh", calendar: "gregory", weekday: "long", day: "numeric", month: "long", year: "numeric",
  }).format(date);
  const outflow = data ? addMoney(data.totals.month.bills, data.totals.month.expenses) : "0.00";
  const mixTotal = data ? addMoney(addMoney(data.paymentMix.cash, data.paymentMix.card), data.paymentMix.channels) : "0.00";
  const mixCash = data && Number(mixTotal) > 0 ? Math.max(0, Math.min(100, Number(data.paymentMix.cash) / Number(mixTotal) * 100)) : 0;
  const mixCard = data && Number(mixTotal) > 0 ? Math.max(0, Math.min(100, Number(data.paymentMix.card) / Number(mixTotal) * 100)) : 0;
  const maxTrend = data ? Math.max(0, ...data.trend.flatMap((item) => [Number(item.sales), Number(item.outflow)])) : 0;
  const money = (value: string) => formatSar(value, ar);
  const stats = data ? [
    { title: t("Total sales", "إجمالي المبيعات"), value: money(data.totals.month.sales),
      detail: `${t("This month", "هذا الشهر")} · ${t("Today", "اليوم")} ${money(data.totals.today.sales)}` },
    { title: t("Total outflow", "إجمالي المصروفات والمشتريات"), value: money(outflow),
      detail: `${t("Bills", "المشتريات")} ${money(data.totals.month.bills)} · ${t("Expenses", "المصروفات")} ${money(data.totals.month.expenses)}` },
    { title: t("Net VAT position", "صافي ضريبة القيمة المضافة"), value: money(data.vat.net),
      detail: `${t("Output", "المخرجات")} ${money(data.vat.output)} · ${t("Input", "المدخلات")} ${money(data.vat.input)}` },
    { title: t("Operations & workforce", "العمليات والموظفون"), value: `${data.counts.activeShops} / ${data.counts.activeEmployees} / ${data.counts.activeVehicles}`,
      detail: t("Active shops / employees / vehicles", "الفروع / الموظفون / المركبات النشطة") },
  ] : [];
  const pulse = data ? [
    { label: t("Channel sales", "مبيعات قنوات التوصيل"), value: money(data.channels.salesThisMonth), href: "/settlements" },
    { label: t("Delivery commissions", "عمولات التوصيل"), value: money(data.channels.salesCommissionsThisMonth), href: "/settlements" },
    { label: t("Pending COD cash", "نقد الدفع عند الاستلام المتبقي"), value: money(data.channels.pendingCod), href: "/settlements" },
    { label: t("Pending app payouts", "مستحقات التطبيقات المتبقية"), value: money(data.channels.pendingApps), href: "/settlements" },
    { label: t("Collected this month", "المحصل هذا الشهر"), value: money(data.channels.settledThisMonth), href: "/settlements" },
    { label: t("Cash at branches", "النقد لدى الفروع"), value: money(data.cashControl.cashOnHand), href: "/cash-control" },
    { label: t("Deposits pending verification", "إيداعات بانتظار التحقق"), value: `${data.cashControl.pendingCount} · ${money(data.cashControl.pendingAmount)}`, href: "/cash-control" },
    { label: t("Net cash variance", "صافي فرق النقد"), value: money(data.cashControl.netVarianceThisMonth), href: "/cash-control" },
    { label: t("Partner payouts", "مدفوعات الشركاء"), value: money(data.totals.month.partnerPayouts), href: "/partners" },
    { label: t("Partner receipts", "مقبوضات الشركاء"), value: money(data.totals.month.partnerReceipts), href: "/partners" },
    { label: t("Outstanding advances", "السلف المتبقية"), value: money(data.staff.advanceBalance), href: "/staff-ledger" },
    { label: t("Leave days this month", "أيام الإجازة هذا الشهر"), value: String(data.staff.leaveDaysThisMonth), href: "/staff-ledger" },
    { label: t("Pending approvals", "طلبات بانتظار الموافقة"), value: String(data.counts.pendingApprovals),
      href: `/employees?approvalStatus=PENDING_ADMIN_APPROVAL${scope === "all" ? "" : `&scope=${scope === "slot1" ? "1" : "2"}`}` },
    { label: t("Posted vouchers this month", "القيود المرحلة هذا الشهر"), value: String(data.accounting.postedThisMonth), href: "/accounting" },
    { label: t("Reversals this month", "قيود العكس هذا الشهر"), value: String(data.accounting.reversedThisMonth), href: "/accounting" },
    { label: t("Records awaiting posting", "سجلات بانتظار الترحيل"), value: String(data.accounting.pendingPostings), href: "/accounting" },
  ] : [];

  async function excel() {
    if (!data) return;
    try {
      setError("");
      await exportToXlsx({ fileName: `dashboard-${scope}`, sheetName: "Dashboard",
        columns: [{ key: "label", header: t("Metric", "المؤشر"), width: 40 }, { key: "value", header: t("Value", "القيمة"), width: 48 }],
        rows: [...stats.map((item) => ({ label: item.title, value: item.value })),
          ...pulse.map((item) => ({ label: item.label, value: item.value }))],
      });
    } catch (cause) { console.error("Could not export dashboard:", cause); setError("EXPORT_FAILED"); }
  }
  return <section className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div><h1 className="text-2xl font-bold tracking-tight">{t("Overview", "نظرة عامة")}</h1>
        <p className="mt-1 text-sm text-muted">{dateLabel}</p></div>
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label={t("Company scope", "نطاق الشركة")} className="flex max-w-full flex-wrap gap-1 rounded-xl border border-border bg-surface p-1 shadow-sm">
          {scopeOptions.map((value) => {
            const label = value === "all" ? t("All", "الكل") : nameForSlot(value === "slot1" ? 1 : 2);
            return <button key={value} type="button" aria-pressed={scope === value} title={label} onClick={() => chooseScope(value)}
              className={`max-w-40 truncate rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${scope === value ? "bg-brand-navy text-white" : "text-muted hover:bg-background hover:text-foreground"}`}>{label}</button>;
          })}
        </div>
        <button type="button" className="rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium shadow-sm hover:border-brand-gold" disabled={!data || loading} onClick={() => exportToPdf()}>{t("Print", "طباعة")}</button>
      </div>
    </div>
    {error && <p role="alert" className="text-status-danger">{error === "EXPORT_FAILED" ? t("Could not export the dashboard.", "تعذر تصدير لوحة المعلومات.") : t("Could not load the dashboard. Reload the page.", "تعذر تحميل لوحة المعلومات. أعد تحميل الصفحة.")}</p>}
    {loading && <p role="status" className="text-muted">{t("Loading dashboard...", "جارٍ تحميل لوحة المعلومات...")}</p>}
    {data && !loading && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{stats.map((item, index) => <article key={item.title} className={`${card} min-w-0 p-4`}>
        <div className="flex items-start justify-between gap-2"><h2 className="text-sm font-medium text-muted">{item.title}</h2>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-gold/15 text-brand-gold"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5"><path d={iconPaths[index]} strokeLinecap="round" strokeLinejoin="round" /></svg></span></div>
        <p className="mt-3 break-words text-xl font-bold tabular-nums xl:text-2xl">{item.value}</p>
        <p className="mt-2 text-xs leading-5 text-muted tabular-nums">{item.detail}</p>
      </article>)}</div>
      <div className="grid gap-4 lg:grid-cols-3">
        <article className={`${card} min-w-0 p-5 lg:col-span-2`}>
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-bold">{t("Revenue vs. outflow", "المبيعات مقابل المصروفات")}</h2>
            <p className="mt-1 text-xs text-muted">{t("Last 7 days", "آخر ٧ أيام")}</p></div>
            <div className="flex gap-4 text-xs text-muted"><span><i className="me-1 inline-block h-2 w-2 rounded-full bg-brand-gold" />{t("Sales", "المبيعات")}</span>
              <span><i className="me-1 inline-block h-2 w-2 rounded-full bg-muted/50" />{t("Outflow", "المصروفات والمشتريات")}</span></div></div>
          {data.trend.some((item) => item.hasActivity) ? <div className="mt-6 flex h-48 items-end gap-2 border-b border-border px-1 sm:gap-4">
            {data.trend.map((item) => {
              const label = new Intl.DateTimeFormat(ar ? "ar-SA" : "en-GB", { timeZone: "UTC", calendar: "gregory", day: "numeric", month: "short" }).format(new Date(`${item.date}T12:00:00Z`));
              const shortLabel = new Intl.DateTimeFormat(ar ? "ar-SA" : "en-GB", { timeZone: "UTC", calendar: "gregory", day: "numeric" }).format(new Date(`${item.date}T12:00:00Z`));
              const tooltip = `${label} · ${t("Sales", "المبيعات")}: ${money(item.sales)} · ${t("Outflow", "المصروفات والمشتريات")}: ${money(item.outflow)}`;
              return <div key={item.date} className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
                <button type="button" aria-label={tooltip} title={tooltip} className="flex w-full max-w-16 flex-1 items-end justify-center gap-1 rounded-t outline-brand-gold">
                  <span className="w-1/3 rounded-t bg-brand-gold" style={{ height: `${maxTrend ? Number(item.sales) / maxTrend * 100 : 0}%` }} />
                  <span className="w-1/3 rounded-t bg-muted/40" style={{ height: `${maxTrend ? Number(item.outflow) / maxTrend * 100 : 0}%` }} />
                </button>
                <span className="absolute bottom-full z-10 mb-1 hidden w-max max-w-48 rounded-lg bg-brand-navy px-3 py-2 text-xs text-white shadow-lg group-hover:block group-focus-within:block">{tooltip}</span>
                <span className="mt-2 whitespace-nowrap pb-2 text-[10px] text-muted sm:text-xs"><span className="sm:hidden">{shortLabel}</span><span className="hidden sm:inline">{label}</span></span>
              </div>;
            })}
          </div> : <div className="flex h-48 items-center justify-center text-sm text-muted">{t("No activity in the last 7 days.", "لا توجد حركة خلال آخر ٧ أيام.")}</div>}
        </article>
        <article className={`${card} min-w-0 p-5`}><h2 className="font-bold">{t("Sales & payment mix", "توزيع المبيعات والمدفوعات")}</h2>
          <p className="mt-1 text-xs text-muted">{t("This month", "هذا الشهر")}</p>
          {Number(mixTotal) > 0 ? <div className="mt-5 flex flex-wrap items-center justify-center gap-5">
            <div aria-label={`${t("Cash", "نقدًا")} ${mixCash.toFixed(0)}%`} className="flex h-36 w-36 shrink-0 items-center justify-center rounded-full"
              style={{ background: `conic-gradient(var(--brand-gold) 0% ${mixCash}%, var(--muted) ${mixCash}% ${mixCash + mixCard}%, var(--brand-navy) ${mixCash + mixCard}% 100%)` }}>
              <div className="flex h-24 w-24 flex-col items-center justify-center rounded-full bg-surface text-center"><span className="text-[10px] text-muted">{t("Total", "الإجمالي")}</span>
                <strong className="max-w-22 break-words text-xs tabular-nums">{money(mixTotal)}</strong></div></div>
            <div className="min-w-32 space-y-3 text-sm">{([{ label: t("Cash", "نقدًا"), value: data.paymentMix.cash, dot: "bg-brand-gold" },
              { label: t("Card", "بطاقة"), value: data.paymentMix.card, dot: "bg-muted" },
              { label: t("Delivery channels", "قنوات التوصيل"), value: data.paymentMix.channels, dot: "bg-brand-navy" }]).map((item) => <div key={item.label}>
                <span className="text-muted"><i className={`me-2 inline-block h-2 w-2 rounded-full ${item.dot}`} />{item.label}</span>
                <strong className="mt-1 block tabular-nums">{money(item.value)}</strong></div>)}</div>
          </div> : <div className="flex h-48 items-center justify-center text-sm text-muted">{t("No payment activity this month.", "لا توجد مدفوعات هذا الشهر.")}</div>}
        </article>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <article className={`${card} min-w-0 p-5`}><h2 className="font-bold">{t("Expiry watchlist", "تنبيهات الانتهاء")}</h2>
          <div className="mt-4 flex flex-wrap gap-2">{[
            { label: t("Expired", "منتهي"), value: data.expiry.red, dot: "bg-status-danger" },
            { label: t("0–3 days", "٠–٣ أيام"), value: data.expiry.orange, dot: "bg-status-expiry-orange" },
            { label: t("4–15 days", "٤–١٥ يومًا"), value: data.expiry.yellow, dot: "bg-status-expiry-yellow" },
          ].map((item) => <span key={item.label} className="rounded-full border border-border bg-background px-2.5 py-1 text-xs"><i className={`me-1.5 inline-block h-2 w-2 rounded-full ${item.dot}`} />{item.label} <strong className="tabular-nums">{item.value}</strong></span>)}</div>
          <ul className="mt-3 divide-y divide-border">{data.watchlist.map((item) => <li key={`${item.entityType}-${item.entityId}-${item.docType}`}>
            <Link href={item.detailUrl} className="flex min-w-0 items-center justify-between gap-2 py-2 text-sm hover:text-brand-gold">
              <span className="min-w-0 truncate" title={`${ar ? item.nameAr : item.nameEn} · ${item.documentLabel[language]}`}>{ar ? item.nameAr : item.nameEn} <span className="text-muted">· {item.documentLabel[language]}</span></span>
              <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs tabular-nums ${item.daysRemaining < 0 ? "border-status-danger/40 text-status-danger" : "border-border text-muted"}`}>{item.daysRemaining} {t("days", "يوم")}</span>
            </Link></li>)}</ul>
          {!data.watchlist.length && <p className="py-6 text-sm text-muted">{t("No urgent document expiries.", "لا توجد وثائق تتطلب الانتباه.")}</p>}
          <Link className="mt-3 inline-block text-xs font-semibold text-brand-gold hover:underline" href={`/alerts?scope=${scope}`}>{t("View all alerts", "عرض جميع التنبيهات")} <span aria-hidden="true">{ar ? "←" : "→"}</span></Link>
        </article>
        <article className={`${card} min-w-0 p-5`}><div className="flex items-center justify-between gap-3"><div><h2 className="font-bold">{t("Financial pulse", "المؤشرات المالية")}</h2><p className="mt-1 text-xs text-muted">{t("This month and current balances", "الشهر الحالي والأرصدة الحالية")}</p></div>
          <button type="button" onClick={() => void excel()} className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:border-brand-gold">{t("Export Excel", "تصدير Excel")}</button></div>
          <dl className="mt-3 divide-y divide-border">{pulse.map((item) => <div key={item.label} className="flex items-center justify-between gap-3 py-2.5 text-sm">
            <dt className="text-muted"><Link className="hover:text-brand-gold" href={item.href}>{item.label}</Link></dt><dd className="font-semibold tabular-nums"><Link href={item.href}>{item.value}</Link></dd>
          </div>)}</dl></article>
      </div>
      <div className="print-only"><PrintLayout title={t("Executive dashboard", "لوحة المؤشرات التنفيذية")} subtitle={dateLabel}>
        <PrintSummary items={stats.map((item) => ({ label: item.title, value: item.value }))} />
        <table><thead><tr><th>{t("Metric", "المؤشر")}</th><th>{t("Value", "القيمة")}</th></tr></thead>
          <tbody>{pulse.map((item) => <tr key={item.label}><td>{item.label}</td><td data-print-numeric>{item.value}</td></tr>)}</tbody></table>
      </PrintLayout></div>
    </>}
  </section>;
}
