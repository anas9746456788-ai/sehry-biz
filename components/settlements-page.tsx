"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { Prisma } from "@prisma/client";
import { useLanguage } from "@/components/app-shell";
import { useCompanyLabels } from "@/components/company-labels";
import { buttonClass, inputClass, responseError } from "@/components/company-shared";
import { DocumentCard } from "@/components/document-card";
import { PrintLayout, PrintSummary } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { saudiToday } from "@/lib/expiry";
import { formatSalesMoney } from "@/lib/sales-shared";
import type { SettlementQueueRecord, SettlementRecord, settlementSummary } from "@/lib/settlements";
import type { JsonSafe } from "@/lib/serialize";

type Queue = JsonSafe<SettlementQueueRecord>;
type Settlement = JsonSafe<SettlementRecord>;
type Company = Settlement["company"];
type Data = {
  queue: Queue[]; settlements: Settlement[]; summary: Awaited<ReturnType<typeof settlementSummary>>;
  companies: Company[]; shops: (Settlement["shop"] & { companyId: string })[];
  channels: { id: string; companyId: string; nameEn: string; nameAr: string; channelType: string }[];
};
const statusLabels = { PENDING: ["Pending", "قيد الانتظار"], PARTIAL: ["Partial", "جزئي"], SETTLED: ["Settled", "تم التحصيل"] } as const;

export function SettlementsPage() {
  const { language } = useLanguage(), ar = language === "ar";
  const { lockedScope } = useCompanyLabels();
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [data, setData] = useState<Data | null>(null), [revision, setRevision] = useState(0);
  const [filters, setFilters] = useState({ companyId: "", shopId: "", channelId: "", from: "", to: "", status: "" });
  const [tab, setTab] = useState<"queue" | "history" | "summary">("queue");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [date, setDate] = useState(() => saudiToday().toISOString().slice(0, 10));
  const [destination, setDestination] = useState("CASH_HAND"), [fee, setFee] = useState("0");
  const [driver, setDriver] = useState(""), [notes, setNotes] = useState(""), [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false), [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [companies, setCompanies] = useState<Company[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/settlements?${new URLSearchParams(filters)}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(await responseError(response));
      return response.json() as Promise<Data>;
    }).then((result) => { if (!controller.signal.aborted) { setData(result); setCompanies(result.companies); setLoading(false); } })
      .catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load settlements:", cause); setError("LOAD_FAILED"); setLoading(false); } });
    return () => controller.abort();
  }, [filters, revision]);
  function filter(next: Partial<typeof filters>) {
    setLoading(true); setError(""); setSelected({}); setData(null); setFilters((old) => ({ ...old, ...next }));
  }
  const chosen = (data?.queue ?? []).filter((row) => row.id in selected), first = chosen[0];
  const summaryRows = useMemo(() => {
    const groups = new Map<string, { company: string; channel: string; gross: Prisma.Decimal; commission: Prisma.Decimal; net: Prisma.Decimal; settled: Prisma.Decimal; pending: Prisma.Decimal }>();
    for (const row of data?.queue ?? []) {
      const key = `${row.dailySale.companyId}:${row.salesChannelId}`, old = groups.get(key) ?? {
        company: ar ? row.dailySale.company.nameAr : row.dailySale.company.nameEn,
        channel: ar ? row.salesChannel.nameAr : row.salesChannel.nameEn,
        gross: new Prisma.Decimal(0), commission: new Prisma.Decimal(0), net: new Prisma.Decimal(0),
        settled: new Prisma.Decimal(0), pending: new Prisma.Decimal(0),
      };
      old.gross = old.gross.plus(row.grossAmount); old.commission = old.commission.plus(row.commissionAmount);
      old.net = old.net.plus(row.netReceivable); old.settled = old.settled.plus(row.settledAmount);
      old.pending = old.pending.plus(new Prisma.Decimal(row.netReceivable).minus(row.settledAmount)); groups.set(key, old);
    }
    return [...groups.values()].map((row) => ({ company: row.company, channel: row.channel, gross: row.gross.toFixed(2),
      commission: row.commission.toFixed(2), net: row.net.toFixed(2), settled: row.settled.toFixed(2), pending: row.pending.toFixed(2) }));
  }, [data, ar]);
  const grossAllocation = chosen.reduce((sum, row) => sum.plus(/^\d{1,13}(?:\.\d{1,2})?$/.test(selected[row.id]) ? selected[row.id] : 0), new Prisma.Decimal(0));
  const validFee = /^\d{1,13}(?:\.\d{1,2})?$/.test(fee), netReceived = validFee ? grossAllocation.minus(fee) : null;
  const invalidAllocation = chosen.some((row) => !/^\d{1,13}(?:\.\d{1,2})?$/.test(selected[row.id]) ||
    !new Prisma.Decimal(selected[row.id]).gt(0) || new Prisma.Decimal(selected[row.id]).gt(new Prisma.Decimal(row.netReceivable).minus(row.settledAmount)));
  function canSelect(row: Queue) {
    return row.settlementStatus !== "SETTLED" && (!first || (first.dailySale.shopId === row.dailySale.shopId && first.salesChannelId === row.salesChannelId &&
      (first.salesChannel.channelType !== "OWN_COD" || first.dailySale.saleDate === row.dailySale.saleDate)));
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!first) return;
    setSaving(true); setError("");
    try {
      const payload = { companyId: first.dailySale.companyId, shopId: first.dailySale.shopId, channelId: first.salesChannelId,
        settlementType: first.salesChannel.channelType === "OWN_COD" ? "COD_DRIVER_HANDOVER" : first.salesChannel.channelType === "DELIVERY_APP" ? "DELIVERY_APP_PAYOUT" : "CREDIT_COLLECTION",
        settlementDate: date, paymentDestination: destination, feeAdjustment: fee, driverOrRefName: driver, notes,
        allocations: chosen.map((row) => ({ breakdownId: row.id, amount: selected[row.id] })) };
      const form = new FormData(); form.set("payload", JSON.stringify(payload)); if (file) form.set("file", file);
      const response = await fetch("/api/settlements", { method: "POST", body: form });
      if (!response.ok) throw new Error(await responseError(response));
      setSelected({}); setFile(null); setFee("0"); setNotes(""); setDriver(""); setTab("history");
      setLoading(true); setRevision((v) => v + 1);
    } catch (cause) { console.error("Could not record settlement:", cause); setError(cause instanceof Error ? cause.message : "SAVE_FAILED"); }
    finally { setSaving(false); }
  }
  const messages: Record<string, [string, string]> = {
    OVER_SETTLEMENT: ["The amount exceeds the remaining receivable. Reload and check the allocations.", "المبلغ يتجاوز المستحق المتبقي. أعد التحميل وراجع التوزيع."],
    SALE_NOT_VERIFIED: ["Verify the sales first and choose a settlement date on or after the sale date.", "اعتمد المبيعات أولًا واختر تاريخ تسوية لا يسبق تاريخ المبيعات."],
    INVALID_SETTLEMENT_AMOUNT: ["Check the allocation amounts and fee adjustment.", "راجع مبالغ التوزيع وتسوية الرسوم."],
    CONCURRENT_UPDATE: ["Another collection was recorded. Reload and try again.", "تم تسجيل تحصيل آخر. أعد التحميل وحاول مجددًا."],
    FILE_TOO_LARGE: ["Choose an image no larger than 5 MB.", "اختر صورة لا تتجاوز ٥ ميجابايت."],
  };
  const columns = tab === "summary" ? [
    { key: "company", header: t("Company", "الشركة") }, { key: "channel", header: t("Channel", "القناة") },
    { key: "gross", header: t("Gross sales", "إجمالي المبيعات") }, { key: "commission", header: t("Commissions", "العمولات") },
    { key: "net", header: t("Net receivable", "صافي المستحق") }, { key: "settled", header: t("Collected", "المحصل") }, { key: "pending", header: t("Pending", "المتبقي") },
  ] : [
    { key: "date", header: t("Date", "التاريخ") }, { key: "company", header: t("Company", "الشركة") },
    { key: "shop", header: t("Shop", "الفرع") }, { key: "channel", header: t("Channel", "القناة") },
    ...(tab === "history" ? [
      { key: "gross", header: t("Receivable cleared", "المستحق المسوى") }, { key: "fee", header: t("Fee adjustment", "تسوية الرسوم") },
      { key: "net", header: t("Net received", "صافي المقبوض") }, { key: "destination", header: t("Destination", "الوجهة") },
      { key: "reference", header: t("Driver / reference", "السائق / المرجع") }, { key: "days", header: t("Sale dates", "تواريخ المبيعات") },
      { key: "recordedBy", header: t("Recorded by", "سجله") }, { key: "verifiedBy", header: t("Verified by", "اعتمده") }, { key: "notes", header: t("Notes", "ملاحظات") },
    ] : [
      { key: "gross", header: t("Gross sales", "إجمالي المبيعات") }, { key: "commission", header: t("Commission", "العمولة") },
      { key: "net", header: t("Net receivable", "صافي المستحق") }, { key: "settled", header: t("Collected", "المحصل") },
      { key: "pending", header: t("Pending", "المتبقي") }, { key: "status", header: t("Status", "الحالة") },
      { key: "reference", header: t("Driver / reference", "السائق / المرجع") },
    ]),
  ];
  const rows: Record<string, string>[] = tab === "summary" ? summaryRows : tab === "history" ? (data?.settlements ?? []).map((row) => ({
    date: row.settlementDate.slice(0, 10), company: ar ? row.company.nameAr : row.company.nameEn,
    shop: `${row.shop.shopCode} — ${ar ? row.shop.nameAr : row.shop.nameEn}`, channel: ar ? row.salesChannel.nameAr : row.salesChannel.nameEn,
    gross: row.grossSettledAmount, fee: row.feeAdjustment, net: row.netReceivedAmount,
    destination: row.paymentDestination === "CASH_HAND" ? t("Cash in hand", "نقد بالصندوق") : t("Bank", "البنك"),
    reference: row.driverOrRefName ?? "", days: row.allocations.map((a) => `${a.breakdown.dailySale.saleDate.slice(0, 10)}: ${formatSalesMoney(a.allocatedAmount)}`).join(" / "),
    recordedBy: row.recordedBy.fullName, verifiedBy: row.verifiedBy?.fullName ?? "", notes: row.notes ?? "",
  })) : (data?.queue ?? []).map((row) => ({
    date: row.dailySale.saleDate.slice(0, 10), company: ar ? row.dailySale.company.nameAr : row.dailySale.company.nameEn,
    shop: `${row.dailySale.shop.shopCode} — ${ar ? row.dailySale.shop.nameAr : row.dailySale.shop.nameEn}`,
    channel: ar ? row.salesChannel.nameAr : row.salesChannel.nameEn, gross: row.grossAmount, commission: row.commissionAmount,
    net: row.netReceivable, settled: row.settledAmount, pending: new Prisma.Decimal(row.netReceivable).minus(row.settledAmount).toFixed(2),
    status: statusLabels[row.settlementStatus][ar ? 1 : 0], reference: [row.driverName, row.referenceNote].filter(Boolean).join(" / "),
  }));
  const title = tab === "summary" ? t("Channel Summary", "ملخص القنوات") : tab === "history" ? t("Recorded Settlements", "التسويات المسجلة") : t("Settlement Queue", "قائمة التحصيل");
  const numeric = ["gross", "commission", "net", "settled", "pending", "fee"];
  const table = (print = false) => <table className="w-full border-collapse text-start text-sm tabular-nums"><thead><tr>
    {!print && tab === "queue" && <th className="p-2"><span className="sr-only">{t("Select", "اختر")}</span></th>}
    {columns.map((col) => <th key={col.key} className="border-b border-border p-2 text-start" data-print-numeric={numeric.includes(col.key) ? "" : undefined}>{col.header}</th>)}
    {tab === "history" && <th className="p-2 text-start">{t("Slip", "الإيصال")}</th>}
  </tr></thead><tbody>{rows.map((row, index) => <tr key={index}>
    {!print && tab === "queue" && <td className="border-b border-border p-2"><input type="checkbox" aria-label={`${t("Select", "اختر")} ${row.channel} ${row.date}`} disabled={saving || (!selected[data!.queue[index].id] && !canSelect(data!.queue[index]))}
      checked={data!.queue[index].id in selected} onChange={(e) => {
        const q = data!.queue[index];
        setSelected((old) => { const next = { ...old }; if (e.target.checked) next[q.id] = new Prisma.Decimal(q.netReceivable).minus(q.settledAmount).toFixed(2); else delete next[q.id]; return next; });
      }} /></td>}
    {columns.map((col) => <td key={col.key} className="border-b border-border p-2" data-print-numeric={numeric.includes(col.key) ? "" : undefined} data-print-code={col.key === "date" ? "" : undefined}>{numeric.includes(col.key) ? formatSalesMoney(row[col.key]) : row[col.key]}</td>)}
    {tab === "history" && <td className="border-b border-border p-2">{data?.settlements[index].slipImageUrl && <a href={data.settlements[index].slipImageUrl!} target="_blank" rel="noreferrer">
      <Image src={data.settlements[index].slipImageUrl!} alt={t("Settlement slip", "إيصال التسوية")} width={100} height={80} unoptimized className="max-h-20 max-w-24 object-contain" /></a>}</td>}
  </tr>)}</tbody></table>;
  const kpis = data ? [
    { label: t("Pending COD Cash", "نقد الدفع عند الاستلام المتبقي"), value: data.summary.pendingCod },
    { label: t("Pending Delivery App Payouts", "مستحقات تطبيقات التوصيل المتبقية"), value: data.summary.pendingApps },
    { label: t("Settled This Month", "المحصل هذا الشهر"), value: data.summary.settledThisMonth },
    { label: t("Delivery Commissions This Month", "عمولات التوصيل هذا الشهر"), value: data.summary.commissionsThisMonth },
  ] : [];
  async function excel() {
    try { await exportToXlsx({
      columns: tab === "history" ? [...columns, { key: "slip", header: t("Slip", "الإيصال") }] : columns,
      rows: tab === "history" ? rows.map((row, index) => ({ ...row, slip: data?.settlements[index].slipImageUrl ?? "" })) : rows,
      fileName: "channel-settlements", sheetName: ar ? "تسويات القنوات" : "Channel settlements",
    }); }
    catch (cause) { console.error("Could not export settlements:", cause); setError("EXPORT_FAILED"); }
  }
  return <section className="space-y-4">
    <div className="flex flex-wrap justify-between gap-3"><h1 className="text-2xl font-bold">{t("Settlements / COD & Apps", "التسويات / الدفع عند الاستلام والتطبيقات")}</h1>
      <div className="flex gap-2"><button disabled={loading || !data} className={buttonClass} onClick={() => { try { exportToPdf(); } catch (cause) { console.error(cause); setError("PRINT_FAILED"); } }}>{t("Print A4", "طباعة A4")}</button>
        <button disabled={loading || !data} className={buttonClass} onClick={() => void excel()}>{t("Export Excel", "تصدير Excel")}</button></div></div>
    {error && <p role="alert" className="text-status-danger">{(messages[error] ?? [t("Could not complete the request. Please try again.", "تعذر إكمال الطلب. حاول مجددًا."), "تعذر إكمال الطلب. حاول مجددًا."])[ar ? 1 : 0]}</p>}
    <div role="group" aria-label={t("Company", "الشركة")} className="flex max-w-full flex-wrap gap-1 rounded-xl border border-border bg-surface p-1 shadow-sm">
      {[...(lockedScope ? [] : [{ id: "", label: t("All", "الكل") }]), ...companies.map((c) => ({ id: c.id, label: ar ? c.nameAr : c.nameEn }))].map((item) =>
        <button key={item.id || "all"} type="button" disabled={saving} aria-pressed={filters.companyId === item.id || (!!lockedScope && !filters.companyId)} title={item.label}
          onClick={() => { if (filters.companyId !== item.id) filter({ companyId: item.id, shopId: "", channelId: "" }); }}
          className={`max-w-56 truncate rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${filters.companyId === item.id || (!!lockedScope && !filters.companyId) ? "bg-brand-navy text-white" : "text-muted hover:bg-background hover:text-foreground"}`}>{item.label}</button>)}
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{kpis.map((item) => <article key={item.label} className="rounded-xl border border-border bg-surface p-4">
      <h2 className="text-sm text-muted">{item.label}</h2><strong className="mt-2 block text-xl tabular-nums">{formatSalesMoney(item.value)} {t("SAR", "ر.س")}</strong></article>)}</div>
    <div className="flex flex-wrap gap-2">{(["queue", "history", "summary"] as const).map((key) => <button key={key} className={`${buttonClass} ${tab === key ? "border-brand-gold" : ""}`} aria-pressed={tab === key} onClick={() => setTab(key)}>
      {key === "queue" ? t("Settlement Queue", "قائمة التحصيل") : key === "history" ? t("Recorded Settlements", "التسويات المسجلة") : t("Channel Summary", "ملخص القنوات")}</button>)}</div>
    <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <label>{t("Shop", "الفرع")}<select className={inputClass} value={filters.shopId} onChange={(e) => filter({ shopId: e.target.value })}><option value="">{t("All", "الكل")}</option>
        {data?.shops.map((s) => <option key={s.id} value={s.id}>{s.shopCode} — {ar ? s.nameAr : s.nameEn}</option>)}</select></label>
      <label>{t("Channel", "القناة")}<select className={inputClass} value={filters.channelId} onChange={(e) => filter({ channelId: e.target.value })}><option value="">{t("All", "الكل")}</option>
        {data?.channels.map((c) => <option key={c.id} value={c.id}>{ar ? c.nameAr : c.nameEn}</option>)}</select></label>
      <label>{t("From", "من")}<input type="date" className={inputClass} value={filters.from} onChange={(e) => filter({ from: e.target.value })} /></label>
      <label>{t("To", "إلى")}<input type="date" className={inputClass} value={filters.to} onChange={(e) => filter({ to: e.target.value })} /></label>
      {tab !== "history" && <label>{t("Status", "الحالة")}<select className={inputClass} value={filters.status} onChange={(e) => filter({ status: e.target.value })}><option value="">{t("All", "الكل")}</option>
        {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label[ar ? 1 : 0]}</option>)}</select></label>}
    </fieldset>
    {loading ? <p role="status">{t("Loading...", "جارٍ التحميل...")}</p> : <div className="overflow-x-auto rounded-xl border border-border bg-surface">{table()}{!rows.length && <p className="p-4">{t("No records found.", "لا توجد سجلات.")}</p>}</div>}
    {first && tab === "queue" && <form onSubmit={save} className="space-y-4 rounded-xl border border-brand-gold/50 bg-surface p-4">
      <h2 className="text-xl font-bold">{t("Record Settlement", "تسجيل تحصيل")} — {ar ? first.salesChannel.nameAr : first.salesChannel.nameEn}</h2>
      <p className="text-sm text-muted">{t("Select one shop and channel per payout. COD handovers cover one sale day.", "اختر فرعًا وقناة لكل دفعة. تسليم السائق يغطي يوم مبيعات واحدًا.")}</p>
      <fieldset disabled={saving} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">{chosen.map((row) => <label key={row.id}>{row.dailySale.saleDate.slice(0, 10)}
          <input type="number" inputMode="decimal" min="0.01" max={new Prisma.Decimal(row.netReceivable).minus(row.settledAmount).toFixed(2)} step="0.01" required className={`${inputClass} tabular-nums`} value={selected[row.id]} onChange={(e) => setSelected({ ...selected, [row.id]: e.target.value })} /></label>)}</div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <label>{t("Settlement date", "تاريخ التحصيل")}<input required type="date" className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label>{t("Payment destination", "وجهة التحصيل")}<select className={inputClass} value={destination} onChange={(e) => setDestination(e.target.value)}><option value="CASH_HAND">{t("Cash in hand", "نقد بالصندوق")}</option><option value="BANK">{t("Bank", "البنك")}</option></select></label>
          <label>{t("Fee adjustment (SAR)", "تسوية الرسوم (ر.س)")}<input required type="number" inputMode="decimal" min="0" step="0.01" className={`${inputClass} tabular-nums`} value={fee} onChange={(e) => setFee(e.target.value)} /></label>
          <label>{t("Driver / reference", "السائق / المرجع")}<input maxLength={150} className={inputClass} value={driver} onChange={(e) => setDriver(e.target.value)} /></label>
          <label>{t("Notes", "ملاحظات")}<input maxLength={500} className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        </div>
        <div className="max-w-xs"><DocumentCard label={t("Settlement slip", "إيصال التسوية")} galleryLabel={t("Gallery / File", "المعرض / ملف")} file={file} onChoose={setFile} onRemove={() => setFile(null)} /></div>
      </fieldset>
      <p className="tabular-nums">{t("Receivable cleared", "المستحق المسوى")}: {formatSalesMoney(grossAllocation.toFixed(2))} · {t("Net received", "صافي المقبوض")}: {netReceived ? formatSalesMoney(netReceived.toFixed(2)) : "—"} {t("SAR", "ر.س")}</p>
      {(invalidAllocation || !validFee || netReceived?.lt(0)) && <p role="alert" className="text-status-danger">{t("Check amounts against the remaining balance.", "راجع المبالغ مقابل الرصيد المتبقي.")}</p>}
      <button className={buttonClass} disabled={saving || invalidAllocation || !netReceived || netReceived.lt(0)}>{saving ? t("Saving...", "جارٍ الحفظ...") : t("Record Settlement", "تسجيل التحصيل")}</button>
    </form>}
    <div className="print-only"><PrintLayout title={title} company={companies.find((c) => c.id === filters.companyId)} consolidated={!filters.companyId}
      subtitle={[filters.from, filters.to].filter(Boolean).join(" — ")}>
      <PrintSummary items={kpis.map((item) => ({ label: item.label, value: `${formatSalesMoney(item.value)} ${t("SAR", "ر.س")}` }))} />
      {table(true)}
    </PrintLayout></div>
  </section>;
}
