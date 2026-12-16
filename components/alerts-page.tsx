"use client";

import { useCompanyLabels } from "@/components/company-labels";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import type { getAlerts } from "@/lib/alerts";
import { expiryDocuments, expiryLabels, expirySeverities, type ExpirySeverity } from "@/lib/expiry";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import type { JsonSafe } from "@/lib/serialize";

type Alerts = JsonSafe<Awaited<ReturnType<typeof getAlerts>>>;

export function AlertsPage() {
  const { nameForSlot, lockedScope, scopeOptions } = useCompanyLabels();
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const params = useSearchParams();
  const initialScope = params.get("scope");
  const initialSeverity = params.get("severity");
  const [scopeState, setScope] = useState(initialScope === "slot1" || initialScope === "slot2" ? initialScope : "all");
  const scope = lockedScope ?? scopeState;
  const [severity, setSeverity] = useState<string>(
    initialSeverity && (expirySeverities.includes(initialSeverity as ExpirySeverity) || initialSeverity === "ACTION_REQUIRED") ? initialSeverity : "ALL",
  );
  const [entityType, setEntityType] = useState("ALL");
  const [docType, setDocType] = useState("ALL");
  const [shopId, setShopId] = useState("");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<Alerts | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState<"expiry"|"operational">("expiry");
  const operational = (data as Alerts & { operational?: { id:string; priority:string; titleEn:string; titleAr:string; detailEn:string; detailAr:string; detailUrl:string }[] })?.operational ?? [];

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ scope, severity, entityType, docType, shopId, search });
    fetch(`/api/alerts?${query}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(`Alerts request failed (${response.status}).`);
      return response.json() as Promise<Alerts>;
    }).then((result) => {
      if (!controller.signal.aborted) { setData(result); setError(false); setLoading(false); }
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) { console.error("Could not load expiry alerts:", cause); setError(true); setData(null); setLoading(false); }
    });
    return () => controller.abort();
  }, [scope, severity, entityType, docType, shopId, search]);

  function change(action: () => void) { setLoading(true); action(); }
  const company = scope === "all" ? undefined : data?.companies.find((item) => item.companySlot === (scope === "slot1" ? 1 : 2));
  const scopeName = scope === "all" ? t("All / Consolidated", "الكل / موحد")
    : nameForSlot(scope === "slot1" ? 1 : 2);
  const columns = [
    { key: "entity", header: t("Entity", "النوع"), width: 16 },
    { key: "code", header: t("Code", "الرمز"), width: 18 },
    { key: "name", header: t("Name / plate", "الاسم / اللوحة"), width: 30 },
    { key: "shop", header: t("Shop", "الفرع"), width: 25 },
    { key: "company", header: t("VAT company", "الشركة الضريبية"), width: 25 },
    { key: "document", header: t("Document", "الوثيقة"), width: 25 },
    { key: "expiry", header: t("Expiry date", "تاريخ الانتهاء"), width: 16 },
    { key: "days", header: t("Days remaining", "الأيام المتبقية"), width: 18 },
    { key: "severity", header: t("Status", "الحالة"), width: 20 },
  ];
  const rows = (data?.items ?? []).map((item) => ({
    entity: item.entityType === "EMPLOYEE" ? t("Employee", "موظف") : t("Vehicle", "مركبة"),
    code: item.code, name: ar ? item.nameAr : item.nameEn,
    shop: item.shop ? `${item.shop.shopCode} — ${ar ? item.shop.nameAr : item.shop.nameEn}` : "—",
    company: ar ? item.company.nameAr : item.company.nameEn,
    document: item.documentLabel[language], expiry: item.expiryDate.slice(0, 10),
    days: item.daysRemaining, severity: expiryLabels[item.severity][language], severityClass: expiryLabels[item.severity].className, detailUrl: item.detailUrl,
  }));
  async function excel() {
    try { await exportToXlsx({ fileName: "expiry-alerts", sheetName: "Expiry alerts", columns, rows }); }
    catch (cause) { console.error("Could not export expiry alerts:", cause); setError(true); }
  }
  function print() {
    try { exportToPdf(); } catch (cause) { console.error("Could not print expiry alerts:", cause); setError(true); }
  }
  const table = <table className="w-full border-collapse text-start text-sm">
    <thead><tr>{columns.map((column) => <th key={column.key} data-print-numeric={column.key === "days" ? "" : undefined} data-print-code={["code", "expiry"].includes(column.key) ? "" : undefined} className="border-b border-border p-2 text-start">{column.header}</th>)}
      <th className="border-b border-border p-2 text-start print:hidden">{t("Record", "السجل")}</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={`${row.detailUrl}-${row.document}`}>
      {columns.map((column) => <td key={column.key} data-print-numeric={column.key === "days" ? "" : undefined} data-print-code={["code", "expiry"].includes(column.key) ? "" : undefined} className={`border-b border-border p-2 ${column.key === "severity" ? row.severityClass : ""}`}>{row[column.key as keyof typeof row]}</td>)}
      <td className="border-b border-border p-2 print:hidden"><Link className="underline hover:text-brand-gold" href={row.detailUrl}>{t("Open record", "فتح السجل")}</Link></td>
    </tr>)}{!rows.length && <tr><td className="p-3" colSpan={columns.length + 1}>{t("No matching alerts.", "لا توجد تنبيهات مطابقة.")}</td></tr>}</tbody>
  </table>;
  return <section>
    <nav className="mb-4 flex gap-2" aria-label={t("Alert tabs","تبويبات التنبيهات")}>
      <button type="button" className={`${buttonClass} ${tab==="expiry"? "border-brand-gold":""}`} aria-pressed={tab==="expiry"} onClick={()=>setTab("expiry")}>{t("Expiry Watchlist","قائمة انتهاء الوثائق")}</button>
      <button type="button" className={`${buttonClass} ${tab==="operational"? "border-brand-gold":""}`} aria-pressed={tab==="operational"} onClick={()=>setTab("operational")}>{t("Operational & Financial","تشغيلي ومالي")}</button>
    </nav>
    {tab==="operational" ? <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{t("Operational & Financial Alerts","تنبيهات التشغيل والمالية")}</h1>
        <button type="button" className={buttonClass} onClick={print}>{t("Print A4", "طباعة A4")}</button>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full text-sm"><thead><tr><th className="p-3 text-start">{t("Priority","الأولوية")}</th><th className="p-3 text-start">{t("Alert","تنبيه")}</th><th className="p-3 text-start">{t("Detail","التفاصيل")}</th><th className="p-3" /></tr></thead>
        <tbody>{operational.map((alert)=><tr key={alert.id} className="border-t border-border"><td className="p-3">{ar?(alert.priority==="Critical"?"عاجل":alert.priority==="Pending"?"معلق":"يتطلب مراجعة"):alert.priority}</td><td className="p-3">{ar?alert.titleAr:alert.titleEn}</td><td className="p-3">{ar?alert.detailAr:alert.detailEn}</td><td className="p-3 print:hidden"><Link className="underline" href={alert.detailUrl}>{t("Open","فتح")}</Link></td></tr>)}
        {!operational.length&&<tr><td colSpan={4} className="p-6 text-center text-muted">{t("No operational alerts.","لا توجد تنبيهات تشغيلية.")}</td></tr>}</tbody></table>
      </div>
      <div className="print-only"><PrintLayout title={t("Operational Alerts Summary","ملخص التنبيهات التشغيلية")} signatures><table><thead><tr><th>{t("Priority","الأولوية")}</th><th>{t("Alert","التنبيه")}</th><th>{t("Detail","التفاصيل")}</th></tr></thead><tbody>{operational.map((alert)=><tr key={alert.id}><td>{ar?(alert.priority==="Critical"?"عاجل":alert.priority==="Pending"?"معلق":"يتطلب مراجعة"):alert.priority}</td><td>{ar?alert.titleAr:alert.titleEn}</td><td>{ar?alert.detailAr:alert.detailEn}</td></tr>)}</tbody></table></PrintLayout></div>
    </section> : <>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">{t("Expiry alerts", "تنبيهات انتهاء الوثائق")}</h1>
      <div className="flex gap-2"><button type="button" className={buttonClass} onClick={print} disabled={!data || loading}>{t("Print A4", "طباعة A4")}</button>
        <button type="button" className={buttonClass} onClick={() => void excel()} disabled={!data || loading}>{t("Export Excel", "تصدير Excel")}</button></div>
    </div>
    {error && <p role="alert" className="mb-4 text-status-danger">{t("Could not complete the request. Please try again.", "تعذر إكمال الطلب. يرجى المحاولة مجددًا.")}</p>}
    <div className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {expirySeverities.map((level) => <button key={level} type="button" aria-pressed={severity === level}
        onClick={() => change(() => setSeverity(severity === level ? "ALL" : level))}
        className={`rounded-lg border bg-surface p-4 text-start ${expiryLabels[level].className} ${severity === level ? "ring-2 ring-brand-gold" : ""}`}>
        <span className="block font-semibold">{expiryLabels[level][language]}</span><span className="text-2xl font-bold">{data?.summary[level] ?? "—"}</span>
      </button>)}
    </div>
    <div role="group" aria-label={t("VAT company scope", "نطاق الشركة الضريبية")} className="mb-4 flex flex-wrap gap-2 rounded-xl bg-brand-navy p-2">
      {scopeOptions.map((value) => <button key={value} type="button" aria-pressed={scope === value} title={value === "all" ? t("All / Consolidated", "الكل / موحد") : nameForSlot(value === "slot1" ? 1 : 2)}
        onClick={() => { if (scope !== value) change(() => { setScope(value); setShopId(""); }); }}
        className={`max-w-56 truncate rounded-lg px-4 py-2 font-semibold ${scope === value ? "bg-brand-gold text-brand-navy" : "text-white hover:bg-brand-navy-hover"}`}>
        {value === "all" ? t("All / Consolidated", "الكل / موحد") : nameForSlot(value === "slot1" ? 1 : 2)}</button>)}
    </div>
    <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <label>{t("Entity", "النوع")}<select className={inputClass} value={entityType} onChange={(e) => change(() => setEntityType(e.target.value))}>
        <option value="ALL">{t("All", "الكل")}</option><option value="EMPLOYEE">{t("Employees", "الموظفون")}</option><option value="VEHICLE">{t("Vehicles", "المركبات")}</option></select></label>
      <label>{t("Document type", "نوع الوثيقة")}<select className={inputClass} value={docType} onChange={(e) => change(() => setDocType(e.target.value))}>
        <option value="ALL">{t("All", "الكل")}</option>{Object.entries(expiryDocuments).map(([key, label]) => <option value={key} key={key}>{label[language]}</option>)}</select></label>
      <label>{t("Shop", "الفرع")}<select className={inputClass} value={shopId} onChange={(e) => change(() => setShopId(e.target.value))}>
        <option value="">{t("All", "الكل")}</option>{data?.shops.map((shop) => <option value={shop.id} key={shop.id}>{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</option>)}</select></label>
      <label>{t("Search", "بحث")}<input className={inputClass} value={search} maxLength={200} onChange={(e) => change(() => setSearch(e.target.value))} /></label>
    </div>
    {severity !== "ALL" && <button className={`${buttonClass} mb-3`} type="button" onClick={() => change(() => setSeverity("ALL"))}>{t("Show all statuses", "عرض جميع الحالات")}</button>}
    {loading && <p role="status" className="mb-3 text-muted">{t("Loading alerts...", "جارٍ تحميل التنبيهات...")}</p>}
    {data && !loading && <><div className="overflow-x-auto rounded-xl border border-border bg-surface">{table}</div>
      <div className="print-only"><PrintLayout title={`${t("Expiry alerts", "تنبيهات انتهاء الوثائق")} — ${scopeName}`} company={company} consolidated={scope === "all"}>
        <div data-print-summary className="mb-4 flex flex-wrap gap-4">{expirySeverities.map((level) => <span key={level}>{expiryLabels[level][language]}: {data.summary[level]}</span>)}</div>{table}</PrintLayout></div></>}
    </>}
  </section>;
}
