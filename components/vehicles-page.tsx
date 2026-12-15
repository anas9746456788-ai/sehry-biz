"use client";

import { useCompanyLabels } from "@/components/company-labels";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass, responseError } from "@/components/company-shared";
import { DocumentCard } from "@/components/document-card";
import { LockedId } from "@/components/locked-id";
import type { Company } from "@/components/company-shared";
import type { Employee } from "@/components/employee-shared";
import { PrintLayout } from "@/components/print-layout";
import type { Shop } from "@/components/shop-shared";
import { expiryStatus, statusClass, statusText, vehicleDocuments } from "@/components/vehicle-shared";
import type { Vehicle, VehicleDocField } from "@/components/vehicle-shared";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { SaudiPlateBadge, SaudiPlateInput } from "@/components/saudi-license-plate";
import { plateFromValues, toArabicDigits } from "@/lib/saudi-plate";

const empty = { companyId: "", shopId: "", driverEmpId: "", numberPlateEn: "", numberPlateAr: "", status: "ACTIVE",
  istimaraExp: "", tameenExp: "", fahasExp: "", operatingCardExp: "" };
type Form = typeof empty;
type Uploads = Partial<Record<VehicleDocField, File>>;

export function VehiclesPage() {
  const { nameForSlot } = useCompanyLabels();
  const { language } = useLanguage(), ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [shops, setShops] = useState<Shop[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [scope, setScope] = useState("");
  const [shop, setShop] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [uploads, setUploads] = useState<Uploads>({});
  const [removed, setRemoved] = useState<Partial<Record<VehicleDocField, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    Promise.all(["/api/vehicles", "/api/companies", "/api/shops", "/api/employees"].map((url) => fetch(url, { cache: "no-store", signal: controller.signal })))
      .then(async (responses) => {
        for (const response of responses) if (!response.ok) throw new Error(await responseError(response));
        const [v, c, s, e]: [Vehicle[], Company[], Shop[], Employee[]] = await Promise.all(responses.map((response) => response.json())) as [Vehicle[], Company[], Shop[], Employee[]];
        if (!controller.signal.aborted) { setVehicles(v); setCompanies(c); setShops(s); setEmployees(e); setLoaded(true); }
      }).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load vehicles:", cause); setError("LOAD_FAILED"); } });
    return () => controller.abort();
  }, []);
  const filtered = useMemo(() => vehicles.filter((v) => (!scope || String(v.company.companySlot) === scope) &&
    (!shop || v.shopId === shop) && (!status || v.status === status) &&
    [v.vehicleCode, v.numberPlateEn, v.numberPlateAr].some((value) => value.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))),
  [vehicles, scope, shop, status, search]);
  async function edit(vehicle?: Vehicle) {
    setError(""); setUploads({}); setRemoved({}); setEditing(vehicle?.id ?? null);
    setCode(vehicle?.vehicleCode ?? "");
    setForm(vehicle ? { companyId: vehicle.companyId, shopId: vehicle.shopId ?? "", driverEmpId: vehicle.driverEmpId ?? "",
      numberPlateEn: vehicle.numberPlateEn, numberPlateAr: vehicle.numberPlateAr, status: vehicle.status,
      istimaraExp: vehicle.istimaraExp?.slice(0, 10) ?? "", tameenExp: vehicle.tameenExp?.slice(0, 10) ?? "",
      fahasExp: vehicle.fahasExp?.slice(0, 10) ?? "", operatingCardExp: vehicle.operatingCardExp?.slice(0, 10) ?? "" } : empty);
    if (!vehicle) {
      try {
        const response = await fetch("/api/vehicles/preview-code", { cache: "no-store" });
        if (!response.ok) throw new Error(await responseError(response));
        const result: { code: string } = await response.json(); setCode(result.code);
      } catch (cause) { console.error("Could not load vehicle code:", cause); setError("LOAD_FAILED"); }
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    setBusy(true); setError("");
    let saved = false;
    try {
      const response = await fetch(editing ? `/api/vehicles/${editing}` : "/api/vehicles", {
        method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
      });
      if (!response.ok) throw new Error(await responseError(response));
      let vehicle: Vehicle = await response.json(); saved = true; setEditing(vehicle.id);
      setCode(vehicle.vehicleCode);
      setVehicles((current) => [vehicle, ...current.filter((item) => item.id !== vehicle.id)]);
      for (const [field, shouldRemove] of Object.entries(removed)) {
        if (!shouldRemove) continue;
        const response = await fetch(`/api/vehicles/${vehicle.id}/docs`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ field }) });
        if (!response.ok) throw new Error(await responseError(response));
        vehicle = await response.json();
        setVehicles((current) => [vehicle, ...current.filter((item) => item.id !== vehicle.id)]);
        setRemoved((current) => ({ ...current, [field]: false }));
      }
      for (const [field, file] of Object.entries(uploads)) {
        if (!file) continue;
        const body = new FormData(); body.append("field", field); body.append("file", file);
        const upload = await fetch(`/api/vehicles/${vehicle.id}/docs`, { method: "POST", body });
        if (!upload.ok) throw new Error(await responseError(upload));
        vehicle = await upload.json();
        setVehicles((current) => [vehicle, ...current.filter((item) => item.id !== vehicle.id)]);
        setUploads((current) => ({ ...current, [field]: undefined }));
      }
      setForm(null); setUploads({}); setEditing(null);
    } catch (cause) {
      console.error("Could not save vehicle:", cause);
      setError(saved ? "UPLOAD_FAILED" : cause instanceof Error ? cause.message : "SERVER_ERROR");
    } finally { setBusy(false); }
  }
  const driver = employees.find((employee) => employee.id === form?.driverEmpId);
  const driverStatus = driver ? expiryStatus(driver.saudiIdExp, Boolean(driver.nationalIdNo)) : null;
  const companyHeader = companies.find((company) => String(company.companySlot) === scope);
  const report = filtered.map((v) => {
    const plate = plateFromValues(v.numberPlateEn, v.numberPlateAr);
    return { code: v.vehicleCode, plate: plate ? `${toArabicDigits(plate.digits)} ${plate.arabicLetters} | ${plate.digits} ${plate.englishLetters}` : `${v.numberPlateEn} / ${v.numberPlateAr}`,
    company: ar ? v.company.nameAr : v.company.nameEn,
    shop: v.shop?.shopCode ?? "", driver: v.driver ? `${v.driver.empCode} — ${ar ? v.driver.nameAr : v.driver.nameEn}` : "",
    iqama: v.driverIqamaWarning ? statusText(v.driverIqamaWarning, ar) : "", status: statusText(v.status, ar) }; });
  const columns = [{ key: "code", header: t("Code", "الرمز") }, { key: "plate", header: t("Plate", "اللوحة") },
    { key: "company", header: t("Company", "الشركة") }, { key: "shop", header: t("Shop", "الفرع") },
    { key: "driver", header: t("Driver", "السائق") }, { key: "iqama", header: t("Driver Iqama", "إقامة السائق") },
    { key: "status", header: t("Status", "الحالة") }];
  const errorMessage = error === "DUPLICATE_VEHICLE" ? t("Vehicle code or plate already exists.", "رمز المركبة أو اللوحة مستخدم بالفعل.")
    : error === "INVALID_DRIVER" ? t("Select an active driver.", "اختر سائقًا نشطًا.")
      : error === "UPLOAD_FAILED" ? t("Vehicle saved, but a document upload failed. Retry the form.", "تم حفظ المركبة لكن فشل رفع مستند. أعد المحاولة.")
        : t("The request failed. Check the fields and try again.", "فشل الطلب. تحقق من الحقول وحاول مجددًا.");
  return <section>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{t("Vehicles", "المركبات")}</h1>
      <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} disabled={!loaded} onClick={() => { try { exportToPdf(); } catch (cause) { console.error(cause); setError("EXPORT_FAILED"); } }}>{t("Print A4", "طباعة A4")}</button>
        <button type="button" className={buttonClass} disabled={!loaded} onClick={() => { void exportToXlsx({ columns, rows: report, sheetName: "Vehicles", fileName: "vehicles" }).catch((cause) => { console.error(cause); setError("EXPORT_FAILED"); }); }}>{t("Export Excel", "تصدير Excel")}</button>
        <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} disabled={!loaded} onClick={() => void edit()}>{t("Add vehicle", "إضافة مركبة")}</button></div></div>
    {error && <p role="alert" className="mb-4 text-status-danger">{errorMessage}</p>}
    {form && <form onSubmit={submit} className="mb-5 space-y-4 rounded-xl border border-border bg-surface p-5">
      <h2 className="font-bold">{editing ? t("Edit vehicle", "تعديل المركبة") : t("New vehicle", "مركبة جديدة")}</h2>
      <div className="grid gap-4 rounded-xl border border-border bg-background p-4 sm:grid-cols-2">
        <LockedId label={t("Vehicle ID", "معرّف المركبة")} code={code} />
        <label>{t("VAT company", "الشركة الضريبية")}<select required className={inputClass} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value, shopId: "" })}>
          <option value="">{t("Select", "اختر")}</option>{companies.map((c) => <option key={c.id} value={c.id}>{ar ? c.nameAr : c.nameEn}</option>)}</select></label>
        <label>{t("Shop", "الفرع")}<select className={inputClass} value={form.shopId} onChange={(e) => setForm({ ...form, shopId: e.target.value })}>
          <option value="">{t("None", "بدون")}</option>{shops.filter((s) => s.companyId === form.companyId).map((s) => <option key={s.id} value={s.id}>{s.shopCode} — {ar ? s.nameAr : s.nameEn}</option>)}</select></label>
        <label>{t("Status", "الحالة")}<select className={inputClass} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
          {["ACTIVE", "MAINTENANCE", "INACTIVE"].map((s) => <option key={s} value={s}>{statusText(s, ar)}</option>)}</select></label>
        <div className="sm:col-span-2">
          <span className="mb-2 block text-sm font-medium">{t("Saudi license plate", "لوحة المركبة السعودية")}</span>
          <SaudiPlateInput key={editing ?? "new-vehicle"} valueEn={form.numberPlateEn} valueAr={form.numberPlateAr} ar={ar} preserveLegacy={Boolean(editing)}
            onChange={(english, arabic) => setForm({ ...form, numberPlateEn: english, numberPlateAr: arabic })} />
        </div>
        <label>{t("Driver", "السائق")}<select className={inputClass} value={form.driverEmpId} onChange={(e) => setForm({ ...form, driverEmpId: e.target.value })}>
          <option value="">{t("None", "بدون")}</option>{employees.filter((e) => e.employmentStatus === "ACTIVE").map((e) => <option key={e.id} value={e.id}>{e.empCode} — {ar ? e.nameAr : e.nameEn}</option>)}</select></label>
        <div className="text-sm font-medium">{t("Driver Iqama status", "حالة إقامة السائق")}<div className={`mt-2 rounded border p-2 ${driverStatus ? statusClass(driverStatus) : "border-border text-muted"}`}>{driverStatus ? statusText(driverStatus, ar) : "—"}</div></div>
      </div>
      <fieldset className="rounded-xl border border-border bg-background p-4"><legend className="font-semibold">{t("Documents and expiry dates", "الوثائق وتواريخ الانتهاء")}</legend>
        <div className="grid items-center gap-4 sm:grid-cols-2">{vehicleDocuments.map((doc) => <div key={doc.field} className="contents">
          <div className="rounded-lg border border-border bg-surface p-3 text-sm font-medium">{ar ? doc.ar : doc.en}</div>
          <label>{t(`${doc.en} expiry date`, `تاريخ انتهاء ${doc.ar}`)}<input type="date" className={inputClass} value={form[doc.expiry]} onChange={(e) => setForm({ ...form, [doc.expiry]: e.target.value })} /></label>
        </div>)}</div></fieldset>
      <fieldset className="rounded-xl border border-border bg-background p-4"><legend className="font-semibold">{t("Images / Documents", "الصور والوثائق")}</legend>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{vehicleDocuments.map((doc) => <DocumentCard key={doc.field} label={ar ? doc.ar : doc.en} allowPdf
          file={uploads[doc.field]} url={removed[doc.field] ? null : vehicles.find((v) => v.id === editing)?.[doc.field]}
          onChoose={(file) => { setUploads({ ...uploads, [doc.field]: file }); setRemoved({ ...removed, [doc.field]: false }); }}
          onRemove={() => { setUploads({ ...uploads, [doc.field]: undefined }); setRemoved({ ...removed, [doc.field]: true }); }} />)}</div></fieldset>
      <div className="flex gap-2"><button type="submit" className={`${buttonClass} bg-brand-gold text-brand-navy`} disabled={busy || !code}>{t("Save", "حفظ")}</button>
        <button type="button" className={buttonClass} disabled={busy} onClick={() => setForm(null)}>{t("Cancel", "إلغاء")}</button></div>
    </form>}
    <div className="mb-4 grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-4">
      <label>{t("VAT company", "الشركة الضريبية")}<select className={inputClass} value={scope} onChange={(e) => setScope(e.target.value)}><option value="">{t("All", "الكل")}</option><option value="1">{nameForSlot(1)}</option><option value="2">{nameForSlot(2)}</option></select></label>
      <label>{t("Shop", "الفرع")}<select className={inputClass} value={shop} onChange={(e) => setShop(e.target.value)}><option value="">{t("All", "الكل")}</option>{shops.map((s) => <option key={s.id} value={s.id}>{s.shopCode} — {ar ? s.nameAr : s.nameEn}</option>)}</select></label>
      <label>{t("Status", "الحالة")}<select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("All", "الكل")}</option>{["ACTIVE", "MAINTENANCE", "INACTIVE"].map((s) => <option key={s} value={s}>{statusText(s, ar)}</option>)}</select></label>
      <label>{t("Search", "بحث")}<input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
    </div>
    <div className="overflow-x-auto rounded-xl border border-border bg-surface"><table className="w-full text-start text-sm">
      <thead><tr>{[...columns.map((c) => c.header), t("Documents", "الوثائق"), ""].map((s, i) => <th key={i} className="p-3 text-start">{s}</th>)}</tr></thead>
      <tbody>{filtered.map((v, index) => <tr key={v.id} className="border-t border-border">
        {Object.values(report[index]).map((value, i) => <td key={i} className="p-3">{i === 0 ? <Link className="underline" href={`/vehicles/${v.id}`}>{value}</Link>
          : i === 1 ? <><SaudiPlateBadge plate={plateFromValues(v.numberPlateEn, v.numberPlateAr)} compact />{!plateFromValues(v.numberPlateEn, v.numberPlateAr) && value}</>
          : i === 5 && value ? <span className={`rounded border px-2 py-1 ${statusClass(v.driverIqamaWarning ?? "MISSING")}`}>{value}</span> : value}</td>)}
        <td className="p-3">{vehicleDocuments.map((doc) => <span key={doc.field} className={`me-1 inline-block rounded border px-1 ${statusClass(expiryStatus(v[doc.expiry]))}`}>{ar ? doc.ar : doc.en}: {statusText(expiryStatus(v[doc.expiry]), ar)}</span>)}</td>
        <td className="p-3"><button type="button" className={buttonClass} onClick={() => void edit(v)}>{t("Edit", "تعديل")}</button></td>
      </tr>)}</tbody></table>
      {loaded && !filtered.length && <p className="p-4 text-muted">{t("No vehicles found.", "لا توجد مركبات.")}</p>}</div>
    <div className="print-only"><PrintLayout title={t("Vehicle directory", "دليل المركبات")} company={companyHeader} consolidated={!scope}>
      <p data-print-summary className="mb-4">{t("Vehicles", "المركبات")}: {filtered.length}</p>
      <table className="w-full text-sm"><thead><tr>{columns.map((col) => <th key={col.key} data-print-code={col.key === "code" ? "" : undefined} className="p-2 text-start">{col.header}</th>)}</tr></thead>
        <tbody>{report.map((row) => <tr key={row.code}>{Object.values(row).map((value, i) => <td key={i} data-print-code={i === 0 ? "" : undefined} className="border-t p-2">{value}</td>)}</tr>)}</tbody></table>
    </PrintLayout></div>
  </section>;
}
