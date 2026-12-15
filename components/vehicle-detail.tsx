"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, responseError } from "@/components/company-shared";
import { PrintInfoCard, PrintLayout } from "@/components/print-layout";
import { expiryStatus, statusClass, statusText, vehicleDocuments } from "@/components/vehicle-shared";
import type { Vehicle } from "@/components/vehicle-shared";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { PdfPrintPages } from "@/components/pdf-print-pages";
import { SaudiPlateBadge } from "@/components/saudi-license-plate";
import { plateFromValues } from "@/lib/saudi-plate";

function Viewer({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { language } = useLanguage();
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} onCancel={(event) => { event.preventDefault(); onClose(); }}
    className="m-auto max-h-[95vh] w-[min(95vw,65rem)] rounded-xl border border-brand-gold bg-surface p-4 text-foreground backdrop:bg-black/70">
    <div className="mb-3 flex justify-between gap-2"><h2 className="font-bold">{title}</h2><button type="button" className={buttonClass} onClick={onClose}>{language === "ar" ? "إغلاق" : "Close"}</button></div>
    {url.endsWith(".pdf") ? <iframe title={title} src={url} className="h-[75vh] w-full" /> : <Image src={url} alt={title} width={1200} height={900} unoptimized className="max-h-[75vh] w-full object-contain" />}
  </dialog>;
}
export function VehicleDetail({ id }: { id: string }) {
  const { language } = useLanguage(), ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [error, setError] = useState(false);
  const [viewer, setViewer] = useState<{ url: string; title: string } | null>(null);
  const [pdfState, setPdfState] = useState<Record<string, boolean>>({});
  const onPdfResult = useCallback((url: string, success: boolean) => {
    setPdfState((current) => ({ ...current, [url]: success }));
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/vehicles/${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(await responseError(response));
      return response.json() as Promise<Vehicle>;
    }).then(setVehicle).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load vehicle:", cause); setError(true); } });
    return () => controller.abort();
  }, [id]);
  const rows = vehicle ? [
    { label: t("Vehicle code", "رمز المركبة"), value: vehicle.vehicleCode },
    { label: t("Saudi plate", "اللوحة السعودية"), value: vehicle.numberPlateEn },
    { label: t("VAT company", "الشركة الضريبية"), value: ar ? vehicle.company.nameAr : vehicle.company.nameEn },
    { label: t("Shop", "الفرع"), value: vehicle.shop ? `${vehicle.shop.shopCode} — ${vehicle.shop.nameEn} / ${vehicle.shop.nameAr}` : "—" },
    { label: t("Status", "الحالة"), value: statusText(vehicle.status, ar) },
    { label: t("Driver", "السائق"), value: vehicle.driver ? `${vehicle.driver.empCode} — ${vehicle.driver.nameEn} / ${vehicle.driver.nameAr}` : "—" },
    { label: t("Driver Iqama number", "رقم إقامة السائق"), value: vehicle.driver?.nationalIdNo ?? "—" },
    { label: t("Driver Iqama expiry", "انتهاء إقامة السائق"), value: vehicle.driver?.saudiIdExp?.slice(0, 10) ?? "—" },
    { label: t("Driver Iqama status", "حالة إقامة السائق"), value: vehicle.driverIqamaWarning ? statusText(vehicle.driverIqamaWarning, ar) : "—" },
    ...vehicleDocuments.map((doc) => ({ label: t(`${doc.en} expiry`, `انتهاء ${doc.ar}`),
      value: `${vehicle[doc.expiry]?.slice(0, 10) ?? "—"} — ${statusText(expiryStatus(vehicle[doc.expiry]), ar)}` })),
  ] : [];
  const pdfUrls = vehicle ? vehicleDocuments.map((doc) => vehicle[doc.field]).filter((url): url is string => Boolean(url?.endsWith(".pdf"))) : [];
  const pdfReady = pdfUrls.every((url) => pdfState[url] === true);
  const pdfFailed = pdfUrls.some((url) => pdfState[url] === false);
  function print() { try { exportToPdf(); } catch (cause) { console.error(cause); setError(true); } }
  async function excel() {
    if (!vehicle) return;
    try { await exportToXlsx({ fileName: `vehicle-${vehicle.vehicleCode}`, sheetName: "Vehicle",
      columns: [{ key: "label", header: t("Field", "البيان") }, { key: "value", header: t("Value", "القيمة"), width: 50 }], rows }); }
    catch (cause) { console.error(cause); setError(true); }
  }
  const fields = <dl className="grid gap-3 sm:grid-cols-2">{rows.map((row) => <div key={row.label}><dt className="text-sm">{row.label}</dt><dd className="break-words font-medium">{row.value}</dd></div>)}</dl>;
  return <section>
    {viewer && <Viewer {...viewer} onClose={() => setViewer(null)} />}
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{t("Vehicle details", "تفاصيل المركبة")}</h1>
      <div className="flex flex-wrap gap-2"><Link href="/vehicles" className={buttonClass}>{t("Back", "العودة")}</Link>
        <button type="button" disabled={!vehicle || !pdfReady} className={buttonClass} onClick={print}>{t("Print A4 / PDF", "طباعة A4 / PDF")}</button>
        <button type="button" disabled={!vehicle} className={buttonClass} onClick={() => void excel()}>{t("Export Excel", "تصدير Excel")}</button></div></div>
    {error && <p role="alert" className="mb-4 text-status-danger">{t("Could not complete the request.", "تعذر إكمال الطلب.")}</p>}
    {vehicle && !pdfReady && <p role={pdfFailed ? "alert" : "status"} className="mb-4 text-status-warning">{pdfFailed
      ? t("Could not prepare a PDF for printing. Reload and retry.", "تعذر تجهيز مستند PDF للطباعة. أعد تحميل الصفحة وحاول مجددًا.")
      : t("Preparing PDF documents for printing...", "جارٍ تجهيز مستندات PDF للطباعة...")}</p>}
    {vehicle && <>
      <article className="mb-4 rounded-xl border border-border bg-surface p-5">
        <div className="mb-4"><SaudiPlateBadge plate={plateFromValues(vehicle.numberPlateEn, vehicle.numberPlateAr)} /></div>
        {fields}
      </article>
      {vehicle.driver && <article className={`mb-4 rounded-xl border bg-surface p-5 ${statusClass(vehicle.driverIqamaWarning ?? "MISSING")}`}>
        <h2 className="font-bold">{t("Driver Iqama check", "التحقق من إقامة السائق")}</h2>
        <p>{vehicle.driver.nationalIdNo ?? "—"} · {vehicle.driver.saudiIdExp?.slice(0, 10) ?? "—"} · {statusText(vehicle.driverIqamaWarning ?? "MISSING", ar)}</p></article>}
      <article className="rounded-xl border border-border bg-surface p-5"><h2 className="mb-3 font-bold">{t("Documents", "الوثائق")}</h2>
        <div className="grid gap-4 sm:grid-cols-2">{vehicleDocuments.map((doc) => {
          const url = vehicle[doc.field], title = t(doc.en, doc.ar), state = expiryStatus(vehicle[doc.expiry]);
          return <div key={doc.field} className="rounded border border-border p-3"><h3 className="font-semibold">{title}</h3>
            <p className={statusClass(state)}>{vehicle[doc.expiry]?.slice(0, 10) ?? "—"} · {statusText(state, ar)}</p>
            {url ? <button type="button" className={`${buttonClass} mt-2`} onClick={() => setViewer({ url, title })}>{t("View / zoom", "عرض / تكبير")}</button>
              : <p className="text-muted">{t("Not uploaded", "لم يتم الرفع")}</p>}
          </div>;
        })}</div></article>
      <div className="print-only"><PrintLayout title={t("Vehicle details", "تفاصيل المركبة")} company={vehicle.company} reference={vehicle.vehicleCode}
        subtitle={vehicle.shop ? `${vehicle.shop.shopCode} — ${ar ? vehicle.shop.nameAr : vehicle.shop.nameEn}` : undefined}>
        <div className="print-identity"><div><strong>{vehicle.vehicleCode}</strong>
          <div className="my-2"><SaudiPlateBadge plate={plateFromValues(vehicle.numberPlateEn, vehicle.numberPlateAr)} /></div>
          <p>{vehicle.shop ? `${vehicle.shop.shopCode} — ${ar ? vehicle.shop.nameAr : vehicle.shop.nameEn}` : "—"}</p><p>{statusText(vehicle.status, ar)}</p></div></div>
        <PrintInfoCard title={t("Basic information", "البيانات الأساسية")}>{fields}</PrintInfoCard>
        <section data-print-section={t("Documents", "الوثائق")}><h2 className="mt-4 border-b border-brand-gold font-bold">{t("Documents", "الوثائق")}</h2>
        <div className="print-attachments">{vehicleDocuments.map((doc) => {
          const url = vehicle[doc.field], title = t(doc.en, doc.ar);
          return <div key={doc.field}><p className="font-bold">{title} — {vehicle[doc.expiry]?.slice(0, 10) ?? "—"}</p>
            {url ? url.endsWith(".pdf") ? <PdfPrintPages url={url} onResult={onPdfResult} /> : <Image src={url} alt={title} width={400} height={300} unoptimized className="max-h-48 w-auto object-contain" />
              : <p>{t("Not uploaded", "لم يتم الرفع")}</p>}</div>;
        })}</div></section>
      </PrintLayout></div>
    </>}
  </section>;
}
