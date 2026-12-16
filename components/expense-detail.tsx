"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass } from "@/components/company-shared";
import { PdfPrintPages } from "@/components/pdf-print-pages";
import { PrintInfoCard, PrintLayout, PrintTotals } from "@/components/print-layout";
import type { ExpenseRecord } from "@/lib/expenses";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import type { JsonSafe } from "@/lib/serialize";

type ExpenseDetailRecord = JsonSafe<ExpenseRecord> & {
  employee: { empCode: string; nameEn: string; nameAr: string } | null;
  vehicle: { vehicleCode: string; numberPlateEn: string; numberPlateAr: string } | null;
};

export function ExpenseDetail({ id }: { id: string }) {
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [row, setRow] = useState<ExpenseDetailRecord | null>(null), [error, setError] = useState("");
  const [pdfResult, setPdfResult] = useState<{ url: string; success: boolean } | null>(null);
  const pdfReady = useCallback((url: string, success: boolean) => setPdfResult({ url, success }), []);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/expenses/${id}`, { cache: "no-store", signal: controller.signal }).then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<ExpenseDetailRecord>; })
      .then(setRow).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error(cause); setError("load"); } });
    return () => controller.abort();
  }, [id]);
  if (!row) return <p role={error ? "alert" : "status"}>{error ? t("Could not load expense.", "تعذر تحميل المصروف.") : t("Loading...", "جارٍ التحميل...")}</p>;
  const doc = row.receiptUrl, pdf = doc?.endsWith(".pdf") ?? false, ready = !pdf || (pdfResult?.url === doc && pdfResult.success);
  const formatMoney = (value: string) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed.toFixed(2) : value;
  };
  const payment: Record<string, [string, string]> = { CASH: ["Cash", "نقد"], CARD: ["Card", "بطاقة"], TRANSFER: ["Transfer", "تحويل"] };
  const data = [
    [t("Expense ID", "رقم المصروف"), row.expenseCode], [t("Date", "التاريخ"), row.expenseDate.slice(0, 10)],
    [t("Shop", "الفرع"), row.shop ? `${row.shop.shopCode} — ${ar ? row.shop.nameAr : row.shop.nameEn}` : t("Company overhead", "مصروف الشركة")],
    [t("Company", "الشركة"), ar ? row.company.nameAr : row.company.nameEn],
    [t("Company VAT number", "الرقم الضريبي للشركة"), row.company.vatTrn], [t("Company CR number", "السجل التجاري للشركة"), row.company.crNumber],
    [t("Category", "التصنيف"), ar ? row.category.nameAr : row.category.nameEn],
    [t("Employee", "الموظف"), row.employee ? `${row.employee.empCode} — ${ar ? row.employee.nameAr : row.employee.nameEn}` : row.empId ? t("Unavailable", "غير متاح") : "—"],
    [t("Vehicle", "المركبة"), row.vehicle ? `${row.vehicle.vehicleCode} — ${ar ? row.vehicle.numberPlateAr : row.vehicle.numberPlateEn}` : row.vehicleId ? t("Unavailable", "غير متاح") : "—"],
    [t("Before VAT", "قبل الضريبة"), formatMoney(row.amountExclVat)], [t("Input VAT", "ضريبة المدخلات"), formatMoney(row.vatAmount)], [t("Total", "الإجمالي"), formatMoney(row.totalAmount)],
    [t("Payment method", "طريقة الدفع"), payment[row.paymentMethod]?.[ar ? 1 : 0] ?? row.paymentMethod],
    [t("Reference", "المرجع"), row.refNo ?? "—"], [t("Paid by", "دفع بواسطة"), row.paidBy ?? "—"], [t("Remarks", "ملاحظات"), row.remarks ?? "—"],
    [t("Status", "الحالة"), row.isLocked ? t("Locked", "مقفل") : t("Open", "مفتوح")],
  ];
  const content = <dl className="grid gap-3 sm:grid-cols-2">{data.map(([label, value]) => <div key={label}><dt className="font-semibold">{label}</dt><dd>{value}</dd></div>)}</dl>;
  const financialLabels = [t("Before VAT", "قبل الضريبة"), t("Input VAT", "ضريبة المدخلات"), t("Total", "الإجمالي")];
  return <section><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">{t("Expense voucher", "سند مصروف")}</h1><div className="flex gap-2">
    <Link href="/expenses" className={buttonClass}>{t("Back", "رجوع")}</Link><button className={buttonClass} disabled={!ready} onClick={() => exportToPdf()}>{t("Print A4", "طباعة A4")}</button>
    <button className={buttonClass} onClick={() => void exportToXlsx({ columns: [{ key: "label", header: t("Item", "البيان") }, { key: "value", header: t("Value", "القيمة") }],
      rows: data.map(([label, value]) => ({ label, value })), fileName: `expense-${id}`, sheetName: "Expense" }).catch((cause) => { console.error(cause); setError("export"); })}>{t("Export Excel", "تصدير Excel")}</button></div></div>
    {error && <p role="alert" className="text-status-danger">{t("Could not complete the request.", "تعذر إكمال العملية.")}</p>}
    {pdf && !ready && <p role={pdfResult?.url === doc && !pdfResult.success ? "alert" : "status"}>{pdfResult?.url === doc && !pdfResult.success ? t("Could not prepare receipt.", "تعذر تجهيز الإيصال.") : t("Preparing receipt...", "جارٍ تجهيز الإيصال...")}</p>}
    <div className="rounded border border-border bg-surface p-4">{content}</div>
    {doc && <div className="mt-4 rounded border border-border bg-surface p-4"><a href={doc} target="_blank" rel="noreferrer" className="underline">{t("Open / zoom receipt", "فتح / تكبير الإيصال")}</a>
      {pdf ? <iframe title={t("Receipt", "الإيصال")} src={doc} className="mt-3 h-96 w-full border border-border" /> : <Image src={doc} alt={t("Receipt", "الإيصال")} width={800} height={800} unoptimized className="mt-3 h-auto max-w-full" />}</div>}
    <div className="print-only"><PrintLayout title={t("Expense voucher", "سند مصروف")} company={row.company} reference={row.expenseCode}
      subtitle={`${row.shop?.shopCode ?? t("Company overhead", "مصروف الشركة")} — ${row.expenseDate.slice(0, 10)}`}>
      <PrintInfoCard title={t("Expense details", "تفاصيل المصروف")}><dl>{data.filter(([label]) => !financialLabels.includes(label)).map(([label, value]) => <div key={label}><dt className="font-semibold">{label}</dt><dd>{value}</dd></div>)}</dl></PrintInfoCard>
      <PrintTotals title={t("Financial breakdown", "التفاصيل المالية")} items={[
        { label: t("Before VAT", "قبل الضريبة"), value: formatMoney(row.amountExclVat) }, { label: t("Input VAT", "ضريبة المدخلات"), value: formatMoney(row.vatAmount) }, { label: t("Total", "الإجمالي"), value: formatMoney(row.totalAmount) }]} />
      {doc && <section data-print-section={t("Receipt", "الإيصال")}><h2 className="font-bold">{t("Receipt", "الإيصال")}</h2><div className="print-attachments"><div>{pdf ? <PdfPrintPages url={doc} onResult={pdfReady} /> : <Image src={doc} alt={t("Receipt", "الإيصال")} width={800} height={800} unoptimized />}</div></div></section>}
    </PrintLayout></div>
  </section>;
}
