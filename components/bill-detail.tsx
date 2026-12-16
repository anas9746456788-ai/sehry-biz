"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass } from "@/components/company-shared";
import { PdfPrintPages } from "@/components/pdf-print-pages";
import { PrintInfoCard, PrintLayout, PrintTotals } from "@/components/print-layout";
import type { BillRecord } from "@/lib/bills";
import { billPaymentLabels, billStatusLabels } from "@/lib/bills-labels";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import type { JsonSafe } from "@/lib/serialize";

export function BillDetail({ id }: { id: string }) {
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [bill, setBill] = useState<JsonSafe<BillRecord> | null>(null), [error, setError] = useState("");
  const [pdfResult, setPdfResult] = useState<{ url: string; success: boolean } | null>(null);
  const pdfReady = useCallback((url: string, success: boolean) => setPdfResult({ url, success }), []);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/bills/${id}`, { cache: "no-store", signal: controller.signal }).then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<JsonSafe<BillRecord>>; })
      .then(setBill).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error(cause); setError("load"); } });
    return () => controller.abort();
  }, [id]);
  if (!bill) return <p role={error ? "alert" : "status"}>{error ? t("Could not load bill.", "تعذر تحميل الفاتورة.") : t("Loading...", "جارٍ التحميل...")}</p>;
  const doc = bill.billPhotoUrl, pdf = doc?.endsWith(".pdf") ?? false, ready = !pdf || (pdfResult?.url === doc && pdfResult.success);
  const formatMoney = (value: string) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed.toFixed(2) : value;
  };
  const data = [
    [t("Bill number", "رقم الفاتورة"), bill.billNumber], [t("Date", "التاريخ"), bill.billDate.slice(0, 10)],
    [t("Shop", "الفرع"), `${bill.shop.shopCode} — ${ar ? bill.shop.nameAr : bill.shop.nameEn}`],
    [t("Company", "الشركة"), ar ? bill.company.nameAr : bill.company.nameEn],
    [t("Company VAT number", "الرقم الضريبي للشركة"), bill.company.vatTrn], [t("Company CR number", "السجل التجاري للشركة"), bill.company.crNumber],
    [t("Supplier", "المورد"), ar ? bill.supplier.nameAr || bill.supplier.nameEn : bill.supplier.nameEn],
    [t("Supplier VAT number", "الرقم الضريبي للمورد"), bill.supplier.vatTrn],
    [t("Before VAT", "قبل الضريبة"), formatMoney(bill.amountExclTax)], [t("Input VAT", "ضريبة المدخلات"), formatMoney(bill.taxAmount)],
    [t("Total", "الإجمالي"), formatMoney(bill.totalAmount)], [t("Payment method", "طريقة الدفع"), billPaymentLabels[bill.paymentMethod]?.[ar ? 1 : 0] ?? bill.paymentMethod],
    [t("Payment status", "حالة الدفع"), billStatusLabels[bill.paymentStatus]?.[ar ? 1 : 0] ?? bill.paymentStatus], [t("Status", "الحالة"), bill.isLocked ? t("Locked", "مقفل") : t("Open", "مفتوح")],
  ];
  const content = <dl className="grid gap-3 sm:grid-cols-2">{data.map(([label, value]) => <div key={label}><dt className="font-semibold">{label}</dt><dd>{value}</dd></div>)}</dl>;
  const financialLabels = [t("Before VAT", "قبل الضريبة"), t("Input VAT", "ضريبة المدخلات"), t("Total", "الإجمالي")];
  return <section><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">{t("Purchase Bill", "فاتورة مشتريات")}</h1><div className="flex gap-2">
    <Link href="/bills" className={buttonClass}>{t("Back", "رجوع")}</Link><button className={buttonClass} disabled={!ready} onClick={() => exportToPdf()}>{t("Print A4", "طباعة A4")}</button>
    <button className={buttonClass} onClick={() => void exportToXlsx({ columns: [{ key: "label", header: t("Item", "البيان") }, { key: "value", header: t("Value", "القيمة") }],
      rows: data.map(([label, value]) => ({ label, value })), fileName: `bill-${id}`, sheetName: "Bill" }).catch((cause) => { console.error(cause); setError("export"); })}>{t("Export Excel", "تصدير Excel")}</button></div></div>
    {error && <p role="alert" className="text-status-danger">{t("Could not complete the request.", "تعذر إكمال العملية.")}</p>}
    {pdf && !ready && <p role={pdfResult?.url === doc && !pdfResult.success ? "alert" : "status"}>{pdfResult?.url === doc && !pdfResult.success ? t("Could not prepare attachment.", "تعذر تجهيز المرفق.") : t("Preparing attachment...", "جارٍ تجهيز المرفق...")}</p>}
    <div className="rounded border border-border bg-surface p-4">{content}</div>
    {doc && <div className="mt-4 rounded border border-border bg-surface p-4"><a href={doc} target="_blank" rel="noreferrer" className="underline">{t("Open / zoom attachment", "فتح / تكبير المرفق")}</a>
      {pdf ? <iframe title={t("Bill attachment", "مرفق الفاتورة")} src={doc} className="mt-3 h-96 w-full border border-border" /> : <Image src={doc} alt={t("Bill attachment", "مرفق الفاتورة")} width={800} height={800} unoptimized className="mt-3 h-auto max-w-full" />}</div>}
    <div className="print-only"><PrintLayout title={t("Purchase Bill", "فاتورة مشتريات")} company={bill.company} reference={bill.billNumber}
      subtitle={`${bill.shop.shopCode} — ${bill.billDate.slice(0, 10)}`}>
      <PrintInfoCard title={t("Bill details", "تفاصيل الفاتورة")}><dl>{data.filter(([label]) => !financialLabels.includes(label)).map(([label, value]) => <div key={label}><dt className="font-semibold">{label}</dt><dd>{value}</dd></div>)}</dl></PrintInfoCard>
      <PrintTotals title={t("Financial breakdown", "التفاصيل المالية")} items={[
        { label: t("Before VAT", "قبل الضريبة"), value: formatMoney(bill.amountExclTax) }, { label: t("Input VAT", "ضريبة المدخلات"), value: formatMoney(bill.taxAmount) }, { label: t("Total", "الإجمالي"), value: formatMoney(bill.totalAmount) }]} />
      {doc && <section data-print-section={t("Bill attachment", "مرفق الفاتورة")}><h2 className="font-bold">{t("Bill attachment", "مرفق الفاتورة")}</h2><div className="print-attachments"><div>{pdf ? <PdfPrintPages url={doc} onResult={pdfReady} /> : <Image src={doc} alt={t("Bill attachment", "مرفق الفاتورة")} width={800} height={800} unoptimized />}</div></div></section>}
    </PrintLayout></div>
  </section>;
}
