"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { getAlerts } from "@/lib/alerts";
import type { OperationalAlert } from "@/lib/operational-alerts";
import { expiryLabels } from "@/lib/expiry";
import type { JsonSafe } from "@/lib/serialize";

type Alerts = JsonSafe<Awaited<ReturnType<typeof getAlerts>>> & { operational?: OperationalAlert[]; operationalSummary?: { critical: number; attention: number; pending: number } };

export function actionableAlertCount(data: Alerts | null): number {
  if (!data) return 0;
  const operational = data.operationalSummary;
  return data.summary.EXPIRED + data.summary.URGENT + data.summary.UPCOMING +
    (operational ? operational.critical + operational.attention + operational.pending : 0);
}

export function AlertIndicator({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`pointer-events-none inline-flex size-2.5 ${className}`}>
    <span className="absolute inline-flex size-2.5 animate-ping rounded-full bg-status-danger opacity-75 motion-reduce:animate-none" />
    <span className="relative inline-flex size-2.5 rounded-full bg-status-danger shadow-[0_0_6px_var(--status-danger)]" />
  </span>;
}

export function useAdminAlerts(enabled: boolean, pathname: string) {
  const [data, setData] = useState<Alerts | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch("/api/alerts?severity=ACTION_REQUIRED", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(`Alerts request failed (${response.status}).`);
        const result: Alerts = await response.json();
        if (!controller.signal.aborted) { setData(result); setError(false); }
      } catch (cause) {
        if (!controller.signal.aborted) { console.error("Could not refresh expiry alerts:", cause); setError(true); }
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener("focus", onFocus); };
  }, [enabled, pathname]);
  return { data: enabled ? data : null, error: enabled && error };
}

export function AlertBell({ data, error, ar }: { data: Alerts | null; error: boolean; ar: boolean }) {
  const [open, setOpen] = useState(false);
  const count = actionableAlertCount(data);
  return <div className="relative">
    <button type="button" aria-label={ar ? "التنبيهات" : "Notifications"}
      aria-expanded={open} aria-controls="expiry-notifications" onClick={() => setOpen(!open)}
      className="relative rounded-lg border border-brand-gold/40 p-2 text-brand-gold-highlight hover:bg-brand-navy-hover">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 20a2 2 0 0 0 4 0" />
      </svg>
      {count > 0 && <><span className="alert-count-badge absolute -end-2 -top-2 min-w-5 rounded-full bg-status-danger px-1 text-center text-xs font-bold text-white">{count}</span>
        <AlertIndicator className="absolute -start-1 -top-1" /></>}
      {error && <span className="absolute -end-1 -top-1 size-2 rounded-full bg-status-warning" />}
    </button>
    {open && <div id="expiry-notifications" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
      className="fixed start-2 end-2 top-16 z-50 mt-2 rounded-xl border border-border bg-surface p-3 text-foreground shadow-xl sm:absolute sm:start-auto sm:end-0 sm:top-full sm:w-[min(22rem,90vw)]">
      <h2 className="mb-2 font-bold">{ar ? "التنبيهات" : "Notifications"}</h2>
      {error && <p role="alert" className="text-sm text-status-danger">{ar ? "تعذر تحديث التنبيهات." : "Could not refresh alerts."}</p>}
      {!data && !error && <p className="text-sm text-muted">{ar ? "جارٍ التحميل..." : "Loading..."}</p>}
      {data && !count && <p className="text-sm text-muted">{ar ? "لا توجد تنبيهات تتطلب إجراء." : "No alerts require action."}</p>}
      {data && count > 0 && <AlertDropdownContent data={data} ar={ar} onNavigate={() => setOpen(false)} />}
      <Link href="/alerts" onClick={() => setOpen(false)} className="mt-3 block rounded-lg bg-brand-gold px-3 py-2 text-center text-sm font-semibold text-brand-navy">
        {ar ? "عرض جميع التنبيهات" : "View All Alerts"}</Link>
    </div>}
  </div>;
}

export function AlertDropdownContent({ data, ar, onNavigate }: { data: Alerts; ar: boolean; onNavigate: () => void }) {
  const expiryCount = data.summary.EXPIRED + data.summary.URGENT + data.summary.UPCOMING;
  const operationalCount = actionableAlertCount(data) - expiryCount;
  return <div className="max-h-80 overflow-y-auto">
    <section aria-label={ar ? "تنبيهات الوثائق" : "Document expiry alerts"}>
      <h3 className="border-b border-border py-2 text-sm font-semibold">{ar ? "تنبيهات الوثائق" : "Document expiry"} <span className="tabular-nums">({expiryCount})</span></h3>
      <ul>{data.items.map((item) => <li key={`${item.entityType}-${item.entityId}-${item.docType}`} className="border-b border-border">
        <Link href={item.detailUrl} onClick={onNavigate} className="block py-2 hover:text-brand-gold">
          <span className="block text-sm font-semibold">{item.code} — {ar ? item.nameAr : item.nameEn}</span>
          <span className={`text-xs ${expiryLabels[item.severity].className}`}>{item.documentLabel[ar ? "ar" : "en"]} · {expiryLabels[item.severity][ar ? "ar" : "en"]} · {item.daysRemaining}</span>
        </Link></li>)}</ul>
    </section>
    <section aria-label={ar ? "التنبيهات التشغيلية" : "Operational alerts"}>
      <h3 className="border-b border-border py-2 text-sm font-semibold">{ar ? "التنبيهات التشغيلية" : "Operational alerts"} <span className="tabular-nums">({operationalCount})</span></h3>
      <ul>{data.operational?.map((item) => <li key={item.id} className="border-b border-border">
        <Link href={item.detailUrl} onClick={onNavigate} className="block py-2 hover:text-brand-gold">
          <span className="block text-sm font-semibold">{ar ? item.titleAr : item.titleEn}</span>
          <span className="text-xs text-muted">{ar ? item.detailAr : item.detailEn}</span>
        </Link></li>)}</ul>
    </section>
  </div>;
}
