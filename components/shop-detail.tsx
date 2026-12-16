"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, responseError } from "@/components/company-shared";
import { PrintInfoCard, PrintLayout } from "@/components/print-layout";
import { exportShops, shopErrorMessage, shopRows } from "@/components/shop-shared";
import type { Shop } from "@/components/shop-shared";
import { exportToPdf } from "@/lib/exports";
import { mapUrl, settlementLabel } from "@/lib/shop-shared";

export function ShopDetail({ id }: { id: string }) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [shop, setShop] = useState<Shop | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/shops/${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response));
        return response.json() as Promise<Shop>;
      }).then(setShop).catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          console.error("Could not load shop:", cause);
          setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
        }
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id]);

  async function excel() {
    if (!shop) return;
    try { setError(""); await exportShops([shop], ar); }
    catch (cause) { console.error("Could not export shop:", cause); setError("SERVER_ERROR"); }
  }
  function print() {
    try { setError(""); exportToPdf(); }
    catch (cause) { console.error("Could not print shop:", cause); setError("SERVER_ERROR"); }
  }
  const location = shop ? mapUrl(shop.googleMapUrl, shop.latitude, shop.longitude) : null;

  return <section>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">{t("Shop details", "تفاصيل الفرع")}</h1>
      <div className="flex flex-wrap gap-2">
        <Link href="/shops" className={buttonClass}>{t("Back to shops", "العودة إلى الفروع")}</Link>
        <button type="button" className={buttonClass} disabled={!shop} onClick={print}>{t("Print A4 / PDF", "طباعة A4 / PDF")}</button>
        <button type="button" className={buttonClass} disabled={!shop} onClick={() => void excel()}>{t("Export Excel", "تصدير Excel")}</button>
      </div>
    </div>
    {error && <p role="alert" className="mb-4 text-status-danger">{shopErrorMessage(error, ar)}</p>}
    {loading && <p className="text-muted">{t("Loading...", "جارٍ التحميل...")}</p>}
    {shop && <>
      <article className="rounded-xl border border-border bg-surface p-5">
        {shop.photoUrl && <a href={shop.photoUrl} target="_blank" rel="noopener noreferrer" aria-label={t("Open photo to zoom", "فتح الصورة للتكبير")}>
          <Image src={shop.photoUrl} alt={t("Shop photo", "صورة الفرع")} width={400} height={300} unoptimized
            className="mb-4 aspect-4/3 w-full max-w-sm rounded border border-border object-cover" />
        </a>}
        <p className="mb-4 inline-block rounded border border-brand-gold px-3 py-1 text-sm font-medium">{settlementLabel(shop.settlementType, ar)}</p>
        {location && <div className="mb-4"><a className={buttonClass} href={location} target="_blank" rel="noopener noreferrer">
          {t("Open in Google Maps", "فتح في خرائط جوجل")}
        </a></div>}
        <dl className="grid gap-4 sm:grid-cols-2">{shopRows(shop, ar).map((row) => <div key={row.label}>
          <dt className="text-sm text-muted">{row.label}</dt><dd className="mt-1 break-words font-medium">{row.value}</dd>
        </div>)}</dl>
      </article>
      <div className="print-only"><PrintLayout company={shop.company} title={t("Shop details", "تفاصيل الفرع")} reference={shop.shopCode}>
        {shop.photoUrl && <section data-print-section={t("Shop photo", "صورة الفرع")} className="print-attachments"><div><Image src={shop.photoUrl} width={240} height={180} unoptimized alt={t("Shop photo", "صورة الفرع")} /></div></section>}
        <PrintInfoCard title={t("Shop details", "تفاصيل الفرع")}><dl>{shopRows(shop, ar).filter((row) => row.label !== t("Photo URL", "رابط الصورة")).map((row) => <div key={row.label}>
          <dt className="font-bold">{row.label}</dt><dd className="break-words">{row.value}</dd>
        </div>)}</dl></PrintInfoCard>
      </PrintLayout></div>
    </>}
  </section>;
}
