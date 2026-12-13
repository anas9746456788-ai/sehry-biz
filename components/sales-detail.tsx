"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass } from "@/components/company-shared";
import { PdfPrintPages } from "@/components/pdf-print-pages";
import { PrintInfoCard, PrintLayout, PrintTotals } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import type { saleBreakdown, SaleRecord } from "@/lib/sales";
import { formatSalesMoney, salesSettlementLabels } from "@/lib/sales-shared";
import type { JsonSafe } from "@/lib/serialize";
import { Prisma } from "@prisma/client";

type Detail = JsonSafe<SaleRecord> & { breakdown: ReturnType<typeof saleBreakdown> };

export function SalesDetail({ id }: { id: string }) {
  const { language } = useLanguage(), ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [sale, setSale] = useState<Detail | null>(null), [error, setError] = useState("");
  const [pdfResult, setPdfResult] = useState<{ url: string; success: boolean } | null>(null);
  const pdfReady = useCallback((url: string, success: boolean) => setPdfResult({ url, success }), []);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/sales/${id}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json() as Promise<Detail>;
    }).then((result) => { if (!controller.signal.aborted) setSale(result); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load sale:", cause); setError("load"); } });
    return () => controller.abort();
  }, [id]);
  if (!sale) return <p role={error ? "alert" : "status"}>{error ? t("Could not load this sale.", "تعذر تحميل سجل المبيعات.") : t("Loading...", "جارٍ التحميل...")}</p>;
  const { breakdown: b, shop, company, channelBreakdowns } = sale;
  const saleDate = sale.saleDate.slice(0, 10);
  const totalReceivable = new Prisma.Decimal(b.cash).plus(b.netSettlement).plus(b.channelNetReceivable).toFixed(2);
  const doc = sale.zReportPdfUrl, pdf = doc?.endsWith(".pdf") ?? false;
  const ready = !pdf || (pdfResult?.url === doc && pdfResult.success);
  const columns = [
    { key: "type", header: t("Card", "البطاقة") }, { key: "gross", header: t("Gross", "الإجمالي") },
    { key: "ratePct", header: t("MDR %", "رسوم البطاقة ٪") }, { key: "fee", header: t("MDR fee", "الرسوم") },
    { key: "vat", header: t("MDR VAT", "ضريبة الرسوم") }, { key: "netSettlement", header: t("Net receivable", "صافي المستحق") },
    { key: "commission", header: t("Delivery commission", "عمولة التوصيل") }, { key: "channelNet", header: t("Channel net receivable", "صافي مستحق القناة") },
  ];
  const channelTable = sale.channelBreakdowns.length > 0 && <table className="w-full border-collapse text-start text-sm tabular-nums">
    <thead><tr>{[t("Channel", "القناة"), t("Gross", "الإجمالي"), t("Commission %", "العمولة %"), t("Commission", "العمولة"), t("Net receivable", "صافي المستحق"), t("Collected", "المحصل")]
      .map((label) => <th key={label} className="border-b border-border p-2 text-start">{label}</th>)}</tr></thead>
    <tbody>{sale.channelBreakdowns.map((item) => <tr key={item.id}>
      <td className="border-b border-border p-2">{ar ? item.salesChannel.nameAr : item.salesChannel.nameEn}</td>
      {[item.grossAmount, item.commissionRateSnapshot, item.commissionAmount, item.netReceivable, item.settledAmount].map((value, index) =>
        <td key={index} data-print-numeric className="border-b border-border p-2">{formatSalesMoney(value)}</td>)}
    </tr>)}</tbody></table>;
  const table = <table className="w-full border-collapse text-start text-sm"><thead><tr>{columns.filter((col) => !["commission", "channelNet"].includes(col.key)).map((col) => <th key={col.key} data-print-numeric={col.key !== "type" ? "" : undefined} className="border-b border-border p-2 text-start">{col.header}</th>)}</tr></thead>
    <tbody>{b.cards.map((card) => <tr key={card.type}>{columns.filter((col) => !["commission", "channelNet"].includes(col.key)).map((col) => <td key={col.key} data-print-numeric={col.key !== "type" ? "" : undefined} className="border-b border-border p-2">{card[col.key as keyof typeof card]}</td>)}</tr>)}</tbody></table>;
  const content = <div className="space-y-4">
    <div data-print-section={t("Basic information", "البيانات الأساسية")} className="grid gap-2 sm:grid-cols-2"><p><strong>{t("Shop", "الفرع")}:</strong> {shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</p>
      <p><strong>{t("Date", "التاريخ")}:</strong> {sale.saleDate.slice(0, 10)}</p>
      <p><strong>{t("Settlement type", "نوع التسوية")}:</strong> {salesSettlementLabels[shop.settlementType]?.[ar ? 1 : 0] ?? shop.settlementType}</p>
      <p><strong>{t("Status", "الحالة")}:</strong> {sale.isLocked ? t("Locked", "مقفل") : t("Open", "مفتوح")}</p></div>
    <div data-print-section={t("Sales summary", "ملخص المبيعات")} className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {[[t("Cash", "النقد"), b.cash], [t("Card gross", "إجمالي البطاقات"), b.cardGross],
        [t("Gross sales", "إجمالي المبيعات"), sale.totalGross], [t("Net sales before VAT", "المبيعات قبل الضريبة"), b.netSales],
        [t("Output VAT", "ضريبة المبيعات"), sale.outputVat], [t("MDR fees", "رسوم البطاقات"), sale.totalMdrFee],
        [t("MDR VAT", "ضريبة الرسوم"), sale.mdrInputVat], [t("Bank receivable", "المستحق البنكي"), sale.netSettlement]]
        .map(([label, amount]) => <p key={label}><strong>{label}:</strong> {formatSalesMoney(amount)} SAR</p>)}
    </div>
    <p className="tabular-nums"><strong>{t("Delivery commissions", "عمولات التوصيل")}:</strong> {formatSalesMoney(b.channelCommission)} SAR · <strong>{t("Net receivable", "صافي المستحق")}:</strong> {formatSalesMoney(totalReceivable)} SAR</p>
    <div data-print-section={t("Card settlement", "تسوية البطاقات")} className="overflow-x-auto">{table}</div>
    {channelTable && <div data-print-section={t("Sales channels", "قنوات المبيعات")} className="overflow-x-auto">{channelTable}</div>}
  </div>;
  async function excel() {
    try { await exportToXlsx({ columns, rows: [
      { type: t("Shop", "الفرع"), gross: `${shop.shopCode} — ${ar ? shop.nameAr : shop.nameEn}` },
      { type: t("VAT company", "الشركة الضريبية"), gross: ar ? company.nameAr : company.nameEn },
      { type: "VAT TRN", gross: company.vatTrn }, { type: "CR", gross: company.crNumber },
      { type: t("Date", "التاريخ"), gross: saleDate },
      { type: t("Cash", "النقد"), gross: b.cash }, { type: t("Gross sales", "إجمالي المبيعات"), gross: b.totalGross },
      { type: t("Net sales before VAT", "المبيعات قبل الضريبة"), gross: b.netSales }, { type: t("Output VAT", "ضريبة المبيعات"), gross: b.outputVat },
      { type: t("MDR fees", "الرسوم"), gross: b.totalMdrFee }, { type: t("MDR VAT", "ضريبة الرسوم"), gross: b.mdrInputVat },
      { type: t("Bank receivable", "المستحق البنكي"), gross: b.netSettlement }, ...b.cards,
      { type: t("Delivery commissions", "عمولات التوصيل"), commission: b.channelCommission },
      { type: t("Net receivable", "صافي المستحق"), channelNet: totalReceivable },
      ...channelBreakdowns.map((item) => ({ type: ar ? item.salesChannel.nameAr : item.salesChannel.nameEn,
        gross: item.grossAmount, commission: item.commissionAmount, channelNet: item.netReceivable })),
    ], fileName: `sale-${id}`, sheetName: "POS settlement" }); }
    catch (cause) { console.error("Could not export sale:", cause); setError("export"); }
  }
  return <section>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{t("Daily Sales & POS Settlement", "المبيعات اليومية وتسوية نقاط البيع")}</h1>
      <div className="flex flex-wrap gap-2"><Link className={buttonClass} href="/sales">{t("Back", "رجوع")}</Link>
        <button className={buttonClass} disabled={!ready} onClick={() => { try { exportToPdf(); } catch (cause) { console.error(cause); setError("print"); } }}>{t("Print A4", "طباعة A4")}</button>
        <button className={buttonClass} onClick={() => void excel()}>{t("Export Excel", "تصدير Excel")}</button></div></div>
    {error && <p role="alert" className="mb-4 text-status-danger">{t("Could not complete the request.", "تعذر إكمال العملية.")}</p>}
    {pdf && !ready && <p role={pdfResult?.url === doc && !pdfResult.success ? "alert" : "status"} className="mb-4 text-status-warning">
      {pdfResult?.url === doc && !pdfResult.success ? t("Could not prepare the PDF for printing.", "تعذر تجهيز ملف PDF للطباعة.") : t("Preparing PDF for printing...", "جارٍ تجهيز ملف PDF للطباعة...")}</p>}
    <div className="rounded border border-border bg-surface p-4">{content}</div>
    {doc && <div className="mt-4 rounded border border-border bg-surface p-4"><h2 className="mb-2 text-lg font-bold">{t("Z-report", "تقرير الإقفال")}</h2>
      <a href={doc} target="_blank" rel="noreferrer" className="underline">{t("Open / zoom attachment", "فتح / تكبير المرفق")}</a>
      {pdf ? <iframe title={t("Z-report", "تقرير الإقفال")} src={doc} className="mt-3 h-96 w-full border border-border" />
        : <Image src={doc} alt={t("Z-report", "تقرير الإقفال")} width={800} height={800} unoptimized className="mt-3 h-auto max-h-[50rem] w-auto max-w-full object-contain" />}</div>}
    <div className="print-only"><PrintLayout title={t("Daily Sales & POS Settlement", "المبيعات اليومية وتسوية نقاط البيع")} company={company}
      reference={id} subtitle={`${shop.shopCode} — ${saleDate}`}>
      <PrintInfoCard title={t("Basic information", "البيانات الأساسية")}><div className="grid gap-2">
        <p><strong>{t("Shop", "الفرع")}:</strong> {shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</p>
        <p><strong>{t("Date", "التاريخ")}:</strong> {saleDate}</p>
        <p><strong>{t("Settlement type", "نوع التسوية")}:</strong> {salesSettlementLabels[shop.settlementType]?.[ar ? 1 : 0] ?? shop.settlementType}</p>
        <p><strong>{t("Status", "الحالة")}:</strong> {sale.isLocked ? t("Locked", "مقفل") : t("Open", "مفتوح")}</p></div></PrintInfoCard>
      <PrintInfoCard title={t("Card settlement", "تسوية البطاقات")}>{table}</PrintInfoCard>
      {channelTable && <PrintInfoCard title={t("Sales channels", "قنوات المبيعات")}>{channelTable}</PrintInfoCard>}
      <PrintTotals title={t("Sales summary", "ملخص المبيعات")} items={[
        { label: t("Cash", "النقد"), value: formatSalesMoney(b.cash) },
        { label: t("Card gross", "إجمالي البطاقات"), value: formatSalesMoney(b.cardGross) },
        { label: t("Net sales before VAT", "المبيعات قبل الضريبة"), value: formatSalesMoney(b.netSales) },
        { label: t("Output VAT", "ضريبة المبيعات"), value: formatSalesMoney(sale.outputVat) },
        { label: t("MDR fees", "رسوم البطاقات"), value: formatSalesMoney(sale.totalMdrFee) },
        { label: t("MDR VAT", "ضريبة الرسوم"), value: formatSalesMoney(sale.mdrInputVat) },
        { label: t("Bank receivable", "المستحق البنكي"), value: formatSalesMoney(sale.netSettlement) },
        { label: t("Channel sales", "مبيعات القنوات"), value: formatSalesMoney(b.channelGross) },
        { label: t("Delivery commissions", "عمولات التوصيل"), value: formatSalesMoney(b.channelCommission) },
        { label: t("Channel net receivable", "صافي مستحق القنوات"), value: formatSalesMoney(b.channelNetReceivable) },
        { label: t("Net receivable", "صافي المستحق"), value: formatSalesMoney(totalReceivable) },
        { label: t("Gross sales", "إجمالي المبيعات"), value: formatSalesMoney(sale.totalGross) }]} />
      {doc && <section data-print-section={t("Z-report", "تقرير الإقفال")}><h2 className="font-bold">{t("Z-report", "تقرير الإقفال")}</h2>
        <div className="print-attachments"><div>{pdf ? <PdfPrintPages url={doc} onResult={pdfReady} /> : <Image src={doc} alt={t("Z-report", "تقرير الإقفال")} width={800} height={800} unoptimized />}</div></div></section>}
    </PrintLayout></div>
  </section>;
}
