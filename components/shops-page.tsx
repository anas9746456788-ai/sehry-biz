"use client";

import { useCompanyLabels } from "@/components/company-labels";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass, responseError } from "@/components/company-shared";
import type { Company } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import { ShopPhotoCropper } from "@/components/shop-photo-cropper";
import { exportShops, shopErrorMessage, shopForm } from "@/components/shop-shared";
import type { Category, Shop, ShopForm } from "@/components/shop-shared";
import { exportToPdf } from "@/lib/exports";
import { mapUrl, settlementLabel, settlementTypes } from "@/lib/shop-shared";

async function loadData(): Promise<[Shop[], Company[], Category[]]> {
  const responses = await Promise.all([
    fetch("/api/shops", { cache: "no-store" }), fetch("/api/companies", { cache: "no-store" }),
    fetch("/api/lookups/shop-categories", { cache: "no-store" }),
  ]);
  for (const response of responses) if (!response.ok) throw new Error(await responseError(response));
  return Promise.all([responses[0].json(), responses[1].json(), responses[2].json()]);
}

export function ShopsPage() {
  const { nameForSlot } = useCompanyLabels();
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [shops, setShops] = useState<Shop[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [slot, setSlot] = useState("");
  const [category, setCategory] = useState("");
  const [settlement, setSettlement] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<ShopForm | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [originalPhoto, setOriginalPhoto] = useState<File | null>(null);
  const [croppedPhoto, setCroppedPhoto] = useState<File | null>(null);
  const [invalidPhoto, setInvalidPhoto] = useState(false);

  useEffect(() => {
    loadData().then(([nextShops, nextCompanies, nextCategories]) => {
      setShops(nextShops); setCompanies(nextCompanies); setCategories(nextCategories);
    }).catch((cause: unknown) => {
      console.error("Could not load shops:", cause);
      setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
      setLoadFailed(true);
    }).finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => shops.filter((shop) =>
    (!slot || String(shop.company.companySlot) === slot) && (!category || shop.categoryId === category) &&
    (!settlement || shop.settlementType === settlement) && (!status || shop.status === status) &&
    [shop.shopCode, shop.nameEn, shop.nameAr].some((value) => value.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())),
  ), [shops, slot, category, settlement, status, search]);
  const companyHeader = slot ? companies.find((company) => String(company.companySlot) === slot) : undefined;

  function openForm(shop?: Shop) {
    setForm(shopForm(shop)); setEditing(shop?.id ?? null);
    setOriginalPhoto(null); setCroppedPhoto(null); setInvalidPhoto(false); setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || (originalPhoto && !croppedPhoto)) return;
    setBusy(true); setError("");
    let saved = false;
    try {
      const response = await fetch(editing ? `/api/shops/${editing}` : "/api/shops", {
        method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
      });
      if (!response.ok) throw new Error(await responseError(response));
      let shop: Shop = await response.json();
      saved = true;
      setEditing(shop.id);
      setShops((current) => [...current.filter((item) => item.id !== shop.id), shop]);
      if (croppedPhoto) {
        const data = new FormData();
        data.append("file", croppedPhoto);
        const upload = await fetch(`/api/shops/${shop.id}/photo`, { method: "POST", body: data });
        if (!upload.ok) throw new Error(`PHOTO_UPLOAD_FAILED:${await responseError(upload)}`);
        shop = await upload.json();
        setShops((current) => [...current.filter((item) => item.id !== shop.id), shop]);
      }
      setForm(null); setEditing(null); setOriginalPhoto(null); setCroppedPhoto(null);
    } catch (cause) {
      console.error("Could not save shop:", cause);
      const code = cause instanceof Error ? cause.message : "SERVER_ERROR";
      setError(saved && croppedPhoto && !code.startsWith("PHOTO_UPLOAD_FAILED:") ? "PHOTO_UPLOAD_FAILED" : code);
    } finally { setBusy(false); }
  }

  async function excel() {
    try { setError(""); await exportShops(filtered, ar); }
    catch (cause) { console.error("Could not export shops:", cause); setError("SERVER_ERROR"); }
  }
  function print() {
    try { setError(""); exportToPdf(); }
    catch (cause) { console.error("Could not print shops:", cause); setError("SERVER_ERROR"); }
  }

  return <section>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">{t("Shops", "الفروع")}</h1>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass} onClick={print} disabled={loading || loadFailed}>{t("Print A4 / PDF", "طباعة A4 / PDF")}</button>
        <button type="button" className={buttonClass} onClick={() => void excel()} disabled={loading || loadFailed}>{t("Export Excel", "تصدير Excel")}</button>
        <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={() => openForm()} disabled={loading || loadFailed}>
          {t("Add shop", "إضافة فرع")}
        </button>
      </div>
    </div>
    {error && <p role="alert" className="mb-4 text-status-danger">{shopErrorMessage(error, ar)}</p>}
    {form && <form onSubmit={submit} className="mb-6 space-y-4 rounded-xl border border-border bg-surface p-5">
      <h2 className="text-lg font-semibold">{editing ? t("Edit shop", "تعديل الفرع") : t("New shop", "فرع جديد")}</h2>
      {!companies.length && <p className="text-status-warning">{t("Configure a VAT company before adding shops.", "أضف شركة ضريبية قبل إضافة الفروع.")}</p>}
      {!categories.length && <p className="text-status-warning">{t("Add a shop category before adding shops.", "أضف تصنيف فرع قبل إضافة الفروع.")}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium">{t("VAT company", "الشركة الضريبية")}
          <select required className={inputClass} value={form.companyId} onChange={(event) => setForm({ ...form, companyId: event.target.value })}>
            <option value="">{t("Select company", "اختر الشركة")}</option>
            {companies.map((company) => <option key={company.id} value={company.id}>{ar ? company.nameAr : company.nameEn}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">{t("Category", "التصنيف")}
          <select required className={inputClass} value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId: event.target.value })}>
            <option value="">{t("Select category", "اختر التصنيف")}</option>
            {categories.map((item) => <option key={item.id} value={item.id}>{ar ? item.nameAr : item.nameEn}{item.isActive ? "" : t(" (inactive)", " (غير نشط)")}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">{t("English name", "الاسم بالإنجليزية")}
          <input required maxLength={200} className={inputClass} value={form.nameEn} onChange={(event) => setForm({ ...form, nameEn: event.target.value })} />
        </label>
        <label className="text-sm font-medium">{t("Arabic name", "الاسم بالعربية")}
          <input required maxLength={200} dir="rtl" className={inputClass} value={form.nameAr} onChange={(event) => setForm({ ...form, nameAr: event.target.value })} />
        </label>
        <label className="text-sm font-medium">{t("Settlement type", "نوع التسوية")}
          <select required className={inputClass} value={form.settlementType} onChange={(event) => setForm({ ...form, settlementType: event.target.value })}>
            {settlementTypes.map((type) => <option key={type} value={type}>{settlementLabel(type, ar)}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">{t("Status", "الحالة")}
          <select className={inputClass} value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
            <option value="ACTIVE">{t("Active", "نشط")}</option><option value="INACTIVE">{t("Inactive", "غير نشط")}</option>
          </select>
        </label>
        <label className="text-sm font-medium">{t("Google Maps URL (optional)", "رابط خرائط جوجل (اختياري)")}
          <input type="url" maxLength={2048} className={inputClass} dir="ltr" value={form.googleMapUrl} onChange={(event) => setForm({ ...form, googleMapUrl: event.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm font-medium">{t("Latitude", "خط العرض")}
            <input type="number" step="0.0000001" min="-90" max="90" className={inputClass} dir="ltr" value={form.latitude} onChange={(event) => setForm({ ...form, latitude: event.target.value })} />
          </label>
          <label className="text-sm font-medium">{t("Longitude", "خط الطول")}
            <input type="number" step="0.0000001" min="-180" max="180" className={inputClass} dir="ltr" value={form.longitude} onChange={(event) => setForm({ ...form, longitude: event.target.value })} />
          </label>
        </div>
        <label className="text-sm font-medium">{t("Shop photo", "صورة الفرع")}
          <input type="file" accept="image/png,image/jpeg,image/webp" className={inputClass} onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            setCroppedPhoto(null); setOriginalPhoto(null); setInvalidPhoto(false); setError("");
            if (file && (file.size === 0 || file.size > 5 * 1024 * 1024)) { setInvalidPhoto(true); setError("FILE_TOO_LARGE"); return; }
            if (file && !["image/png", "image/jpeg", "image/webp"].includes(file.type)) { setInvalidPhoto(true); setError("INVALID_IMAGE_TYPE"); return; }
            setOriginalPhoto(file);
          }} />
        </label>
      </div>
      {originalPhoto && <ShopPhotoCropper key={`${originalPhoto.name}-${originalPhoto.lastModified}`} file={originalPhoto} onCrop={setCroppedPhoto} onError={setError} />}
      <div className="flex gap-2">
        <button type="submit" className={`${buttonClass} bg-brand-gold text-brand-navy`} disabled={busy || invalidPhoto || !companies.length || !categories.length || Boolean(originalPhoto && !croppedPhoto)}>
          {busy ? t("Saving...", "جارٍ الحفظ...") : t("Save", "حفظ")}
        </button>
        <button type="button" className={buttonClass} disabled={busy} onClick={() => { setForm(null); setOriginalPhoto(null); setCroppedPhoto(null); setError(""); }}>{t("Cancel", "إلغاء")}</button>
      </div>
    </form>}
    <div className="mb-4 grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-5">
      <label className="text-sm">{t("VAT company", "الشركة الضريبية")}
        <select className={inputClass} value={slot} onChange={(event) => setSlot(event.target.value)}>
          <option value="">{t("All", "الكل")}</option><option value="1">{nameForSlot(1)}</option><option value="2">{nameForSlot(2)}</option>
        </select>
      </label>
      <label className="text-sm">{t("Category", "التصنيف")}
        <select className={inputClass} value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">{t("All", "الكل")}</option>{categories.map((item) => <option key={item.id} value={item.id}>{ar ? item.nameAr : item.nameEn}</option>)}
        </select>
      </label>
      <label className="text-sm">{t("Settlement type", "نوع التسوية")}
        <select className={inputClass} value={settlement} onChange={(event) => setSettlement(event.target.value)}>
          <option value="">{t("All", "الكل")}</option>{settlementTypes.map((type) => <option key={type} value={type}>{settlementLabel(type, ar)}</option>)}
        </select>
      </label>
      <label className="text-sm">{t("Status", "الحالة")}
        <select className={inputClass} value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">{t("All", "الكل")}</option><option value="ACTIVE">{t("Active", "نشط")}</option><option value="INACTIVE">{t("Inactive", "غير نشط")}</option>
        </select>
      </label>
      <label className="text-sm">{t("Search", "بحث")}
        <input className={inputClass} value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
    </div>
    {loading ? <p className="text-muted">{t("Loading...", "جارٍ التحميل...")}</p> : !loadFailed && <>
      {!filtered.length && <p className="text-muted">{t("No shops found.", "لا توجد فروع.")}</p>}
      <div className="grid gap-4 md:grid-cols-2">{filtered.map((shop) => {
        const location = mapUrl(shop.googleMapUrl, shop.latitude, shop.longitude);
        return <article key={shop.id} className="rounded-xl border border-border bg-surface p-5">
          {shop.photoUrl && <Image src={shop.photoUrl} width={240} height={180} unoptimized alt={t("Shop photo", "صورة الفرع")} className="mb-3 aspect-4/3 w-full max-w-60 rounded object-cover" />}
          <h2 className="text-lg font-semibold">{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</h2>
          <p className="mt-1 text-sm text-muted">{ar ? shop.company.nameAr : shop.company.nameEn}</p>
          <p className="mt-1 text-sm text-muted">{ar ? shop.category.nameAr : shop.category.nameEn} · {settlementLabel(shop.settlementType, ar)} · {shop.status === "ACTIVE" ? t("Active", "نشط") : t("Inactive", "غير نشط")}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={buttonClass} onClick={() => openForm(shop)}>{t("Edit", "تعديل")}</button>
            <Link href={`/shops/${shop.id}`} className={buttonClass}>{t("View details", "عرض التفاصيل")}</Link>
            {location && <a className={buttonClass} href={location} target="_blank" rel="noopener noreferrer">{t("Open in Google Maps", "فتح في خرائط جوجل")}</a>}
          </div>
        </article>;
      })}</div>
    </>}
    <div className="print-only"><PrintLayout title={t("Shops", "الفروع")} company={companyHeader} consolidated={!slot}>
      <table className="w-full text-sm"><thead><tr>{[t("Shop code", "رمز الفرع"), t("Name", "الاسم"), t("Company", "الشركة"), t("Category", "التصنيف"), t("Settlement", "التسوية"), t("Status", "الحالة")].map((heading) =>
        <th key={heading} className="border-b p-2 text-start">{heading}</th>)}</tr></thead>
        <tbody>{filtered.map((shop) => <tr key={shop.id}><td className="p-2">{shop.shopCode}</td><td className="p-2">{ar ? shop.nameAr : shop.nameEn}</td>
          <td className="p-2">{ar ? shop.company.nameAr : shop.company.nameEn}</td><td className="p-2">{ar ? shop.category.nameAr : shop.category.nameEn}</td>
          <td className="p-2">{settlementLabel(shop.settlementType, ar)}</td><td className="p-2">{shop.status === "ACTIVE" ? t("Active", "نشط") : t("Inactive", "غير نشط")}</td></tr>)}</tbody>
      </table>
    </PrintLayout></div>
  </section>;
}
