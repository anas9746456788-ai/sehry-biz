"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useLanguage } from "@/components/app-shell";
import { digitsOnly, pasteDigits } from "@/lib/input-format";
import {
  buttonClass, companyErrorMessage, companyFields, companyForm, exportCompanies,
  inputClass, responseError,
} from "@/components/company-shared";
import type { Company, CompanyForm } from "@/components/company-shared";
import { useCompanyLabels } from "@/components/company-labels";

async function fetchCompanies(): Promise<Company[]> {
  const response = await fetch("/api/companies", { cache: "no-store" });
  if (!response.ok) throw new Error(await responseError(response));
  return response.json();
}

export function CompaniesPage() {
  const { language } = useLanguage();
  const { updateCompany } = useCompanyLabels();
  const ar = language === "ar";
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [form, setForm] = useState<CompanyForm | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [logo, setLogo] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchCompanies().then(setCompanies).catch((error: unknown) => {
      console.error("Could not load companies:", error);
      setError(error instanceof Error ? error.message : "SERVER_ERROR");
      setLoadFailed(true);
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => () => {
    if (preview.startsWith("blob:")) URL.revokeObjectURL(preview);
  }, [preview]);

  function openForm(slot: 1 | 2, company?: Company) {
    setForm(companyForm(slot, company));
    setEditing(company?.id ?? null);
    setLogo(null);
    setPreview(company?.logoUrl ?? "");
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    setBusy(true);
    setError("");
    let companySaved = false;
    try {
      const response = await fetch(editing ? `/api/companies/${editing}` : "/api/companies", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!response.ok) {
        setError(await responseError(response));
        return;
      }
      let company: Company = await response.json();
      companySaved = true;
      updateCompany(company);
      setEditing(company.id);
      setCompanies((current) => [...current.filter((item) => item.id !== company.id), company]);
      if (logo) {
        const data = new FormData();
        data.append("file", logo);
        const upload = await fetch(`/api/companies/${company.id}/logo`, { method: "POST", body: data });
        if (!upload.ok) {
          const reason = await responseError(upload);
          setError(`LOGO_UPLOAD_FAILED:${reason}`);
          return;
        }
        company = await upload.json();
        updateCompany(company);
        setCompanies((current) => [...current.filter((item) => item.id !== company.id), company]);
      }
      setForm(null);
      setLogo(null);
      setPreview("");
      setEditing(null);
    } catch (error) {
      console.error("Could not save company:", error);
      setError(companySaved && logo ? "LOGO_UPLOAD_FAILED" : "SERVER_ERROR");
    } finally {
      setBusy(false);
    }
  }

  async function excel() {
    try {
      setError("");
      await exportCompanies(companies, ar);
    } catch (error) {
      console.error("Could not export companies:", error);
      setError("SERVER_ERROR");
    }
  }

  return (
    <section>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{ar ? "الشركات (رقمان ضريبيان)" : "Companies (2 VAT IDs)"}</h1>
        <button type="button" className={buttonClass} onClick={excel} disabled={loading || loadFailed}>
          {ar ? "تصدير Excel" : "Export Excel"}
        </button>
      </div>
      {error && <p role="alert" className="mb-4 text-status-danger">{companyErrorMessage(error, ar)}</p>}
      {form && <form onSubmit={submit} className="mb-6 space-y-4 rounded-xl border border-border bg-surface p-5">
        <h2 className="text-lg font-semibold">
          {editing ? (ar ? "تعديل الشركة" : "Edit company") : (ar ? `إضافة الشركة ${form.companySlot}` : `Add Company ${form.companySlot}`)}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {companyFields.map((field) => <label key={field.key} className="text-sm font-medium">
            {ar ? field.ar : field.en}
            <input className={inputClass} required={field.required} maxLength={field.max}
              pattern={field.key === "vatTrn" ? "[0-9]{15}" : undefined}
              inputMode={field.key === "vatTrn" ? "numeric" : undefined}
              onPaste={field.key === "vatTrn" ? (event) => pasteDigits(event, 15, (value) => setForm({ ...form, [field.key]: value })) : undefined}
              dir={field.key === "nameAr" || field.key === "nationalAddressAr" ? "rtl" : undefined}
              value={form[field.key]} onChange={(event) => setForm({ ...form, [field.key]: field.key === "vatTrn" ? digitsOnly(event.target.value, 15) : event.target.value })} />
          </label>)}
          <label className="text-sm font-medium">{ar ? "الحالة" : "Status"}
            <select className={inputClass} value={form.status}
              onChange={(event) => setForm({ ...form, status: event.target.value === "INACTIVE" ? "INACTIVE" : "ACTIVE" })}>
              <option value="ACTIVE">{ar ? "نشطة" : "Active"}</option>
              <option value="INACTIVE">{ar ? "غير نشطة" : "Inactive"}</option>
            </select>
          </label>
          <label className="text-sm font-medium">{ar ? "شعار الشركة" : "Company logo"}
            <input className={inputClass} type="file" accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const file = event.target.files?.[0] ?? null;
                setLogo(file);
                setPreview(file ? URL.createObjectURL(file) : "");
              }} />
          </label>
        </div>
        {preview && <Image src={preview} alt={ar ? "معاينة الشعار" : "Logo preview"} width={120} height={120} unoptimized
          className="max-h-30 w-auto rounded border border-border bg-white object-contain p-2" />}
        <div className="flex gap-2">
          <button type="submit" disabled={busy} className="rounded-lg bg-brand-gold px-4 py-2 font-semibold text-brand-navy disabled:opacity-60">
            {busy ? (ar ? "جارٍ الحفظ..." : "Saving...") : (ar ? "حفظ" : "Save")}
          </button>
          <button type="button" className={buttonClass} disabled={busy} onClick={() => { setForm(null); setPreview(""); }}>
            {ar ? "إلغاء" : "Cancel"}
          </button>
        </div>
      </form>}
      {loading ? <p className="text-muted">{ar ? "جارٍ التحميل..." : "Loading..."}</p> : !loadFailed && (
        <div className="grid gap-4 md:grid-cols-2">
          {([1, 2] as const).map((slot) => {
            const company = companies.find((item) => item.companySlot === slot);
            return <article key={slot} className="rounded-xl border border-border bg-surface p-5">
              <h2 className="text-lg font-semibold">{company ? (ar ? company.nameAr : company.nameEn) : (ar ? `الشركة ${slot}` : `Company ${slot}`)}</h2>
              {company ? <>
                {company.logoUrl && <Image src={company.logoUrl} alt={ar ? "شعار الشركة" : "Company logo"} width={80} height={80}
                  unoptimized className="mt-4 max-h-20 w-auto rounded border border-border bg-white object-contain p-1" />}
                <p className="mt-1 text-sm text-muted">{company.companyCode} · {company.vatTrn}</p>
                <p className="mt-1 text-sm text-muted">{company.status === "ACTIVE" ? (ar ? "نشطة" : "Active") : (ar ? "غير نشطة" : "Inactive")}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" className={buttonClass} onClick={() => openForm(slot, company)}>{ar ? "تعديل" : "Edit"}</button>
                  <Link className={buttonClass} href={`/companies/${company.id}`}>{ar ? "عرض التفاصيل" : "View details"}</Link>
                </div>
              </> : <button type="button" className="mt-4 rounded-lg bg-brand-gold px-4 py-2 font-semibold text-brand-navy"
                onClick={() => openForm(slot)}>
                {ar ? "إضافة شركة" : "Add company"}
              </button>}
            </article>;
          })}
        </div>
      )}
    </section>
  );
}
