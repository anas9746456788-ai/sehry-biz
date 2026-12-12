"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass, responseError } from "@/components/company-shared";
import { DocumentCropper } from "@/components/DocumentCropper";
import { documentFields, employeeMessage } from "@/components/employee-shared";
import { EmployeeLookupDialog } from "@/components/employee-lookup-dialog";
import type { EmployeeLookupType } from "@/components/employee-lookup-dialog";
import type { DocumentField, Employee, EmployeeOptions, Option } from "@/components/employee-shared";
import { addressFields, emptyPassportAddress, parsePassportAddress, serializePassportAddress } from "@/lib/passport-address";

const initial = {
  shopId: "", nameEn: "", nameAr: "", nationalityId: "", jobPositionId: "", departmentId: "", email: "",
  phoneCode: "+966", phone: "", passportAddress: "", passportZipCode: "", nationalIdNo: "", saudiIdExp: "",
  baladiyaExp: "", passportNo: "", passportExp: "", bankId: "", bankIban: "", paymentMethod: "WPS_BANK",
  contractType: "FIXED_TERM", isExternal: false, extEmployerName: "", extEmployerPhone: "", careOfDetails: "", careOfPhone: "",
};
type Form = typeof initial;
type Photos = Partial<Record<DocumentField, File>>;

function DocumentInput({ item, onChange, onError }: { item: typeof documentFields[number]; onChange: (field: DocumentField, file: File | null, pending: boolean) => void; onError: (field: DocumentField, message: string) => void }) {
  const { language } = useLanguage();
  const [file, setFile] = useState<File | null>(null);
  const [invalid, setInvalid] = useState(false);
  const crop = useCallback((value: File | null) => onChange(item.field, value, !value), [item.field, onChange]);
  const fail = useCallback((message: string) => onError(item.field, message), [item.field, onError]);
  function choose(next: File | null) {
    onChange(item.field, null, Boolean(next)); setFile(null); setInvalid(false);
    if (next && (next.size === 0 || next.size > 5 * 1024 * 1024)) { setInvalid(true); fail("FILE_TOO_LARGE"); return; }
    if (next && !["image/png", "image/jpeg", "image/webp"].includes(next.type)) { setInvalid(true); fail("INVALID_IMAGE_TYPE"); return; }
    setFile(next);
  }
  return <div className="space-y-2">
    <label className="block text-sm font-medium">{language === "ar" ? item.ar : item.en}
      <input type="file" accept="image/png,image/jpeg,image/webp" className={inputClass} onChange={(event) => choose(event.target.files?.[0] ?? null)} />
    </label>
    <label className="block text-sm">{language === "ar" ? "التقاط صورة بالكاميرا" : "Capture with camera"}
      <input type="file" accept="image/png,image/jpeg,image/webp" capture="environment" className={inputClass} onChange={(event) => choose(event.target.files?.[0] ?? null)} />
    </label>
    {(file || invalid) && <button type="button" className={buttonClass} onClick={() => choose(null)}>{language === "ar" ? "إزالة الصورة" : "Remove image"}</button>}
    {file && <DocumentCropper file={file} width={item.width} height={item.height} onCrop={crop} onError={fail} />}
  </div>;
}

export function EmployeeForm({ manager, id, initialShopId }: { manager: boolean; id?: string; initialShopId?: string }) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const router = useRouter();
  const [form, setForm] = useState<Form>({ ...initial, shopId: initialShopId ?? "" });
  const [address, setAddress] = useState(emptyPassportAddress);
  const [hasLegacyAddress, setHasLegacyAddress] = useState(false);
  const [lookup, setLookup] = useState<EmployeeLookupType | null>(null);
  const [nationalitySearch, setNationalitySearch] = useState("");
  const [options, setOptions] = useState<EmployeeOptions | null>(null);
  const [employeeId, setEmployeeId] = useState(id);
  const [photos, setPhotos] = useState<Photos>({});
  const [pending, setPending] = useState<Partial<Record<DocumentField, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changePhoto = useCallback((field: DocumentField, file: File | null, waiting: boolean) => {
    setPhotos((current) => ({ ...current, [field]: file ?? undefined }));
    setPending((current) => ({ ...current, [field]: waiting }));
  }, []);
  const photoError = useCallback((field: DocumentField, code: string) => {
    setPending((current) => ({ ...current, [field]: true })); setError(code);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const [opts, employee] = await Promise.all([
        fetch("/api/employees/options", { cache: "no-store", signal: controller.signal }),
        id ? fetch(`/api/employees/${id}`, { cache: "no-store", signal: controller.signal }) : Promise.resolve(null),
      ]);
      if (!opts.ok) throw new Error(await responseError(opts));
      if (employee && !employee.ok) throw new Error(await responseError(employee));
      const result: EmployeeOptions = await opts.json();
      const record: Employee | null = employee ? await employee.json() : null;
      return { result, record };
    };
    load().then(({ result, record }) => {
      if (controller.signal.aborted) return;
      setOptions(result);
      if (record) {
        const parsed = parsePassportAddress(record.passportAddress);
        setAddress(parsed); setHasLegacyAddress(Boolean(parsed.legacy));
        setForm({
        shopId: record.shopId, nameEn: record.nameEn, nameAr: record.nameAr, nationalityId: record.nationalityId,
        jobPositionId: record.jobPositionId, departmentId: record.departmentId ?? "", email: record.email ?? "",
        phoneCode: record.phoneCode, phone: record.phone, passportAddress: record.passportAddress ?? "",
        passportZipCode: record.passportZipCode ?? "", nationalIdNo: record.nationalIdNo ?? "",
        saudiIdExp: record.saudiIdExp?.slice(0, 10) ?? "", baladiyaExp: record.baladiyaExp?.slice(0, 10) ?? "",
        passportNo: record.passportNo ?? "", passportExp: record.passportExp?.slice(0, 10) ?? "", bankId: record.bankId ?? "",
        bankIban: record.bankIban ?? "", paymentMethod: record.paymentMethod, contractType: record.contractType,
        isExternal: record.isExternal, extEmployerName: record.extEmployerName ?? "", extEmployerPhone: record.extEmployerPhone ?? "",
        careOfDetails: record.careOfDetails ?? "", careOfPhone: record.careOfPhone ?? "",
        });
      }
    }).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load employee form:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); } });
    return () => controller.abort();
  }, [id]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const passportAddress = serializePassportAddress(address);
    if (passportAddress.trim().length > 5000) { setError("ADDRESS_TOO_LONG"); setBusy(false); return; }
    let saved = false;
    try {
      const response = await fetch(employeeId ? `/api/employees/${employeeId}` : "/api/employees", {
        method: employeeId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, passportAddress }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const employee: Employee = await response.json();
      saved = true; setEmployeeId(employee.id);
      for (const [field, file] of Object.entries(photos)) {
        if (!file) continue;
        const data = new FormData(); data.append("employeeId", employee.id); data.append("field", field); data.append("file", file);
        const upload = await fetch("/api/employees/upload-doc", { method: "POST", body: data });
        if (!upload.ok) throw new Error(await responseError(upload));
      }
      router.push(manager ? "/" : "/employees"); router.refresh();
    } catch (cause) {
      console.error("Could not save employee:", cause);
      setError(saved ? "UPLOAD_FAILED" : cause instanceof Error ? cause.message : "SERVER_ERROR");
    } finally { setBusy(false); }
  }
  const field = (key: keyof Omit<Form, "isExternal">, en: string, arabic: string, required = false, type = "text", max?: number) =>
    <label className="block text-sm font-medium">{t(en, arabic)}
      <input className={inputClass} type={type} required={required} maxLength={max} value={form[key]}
        onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
    </label>;
  const select = (key: "shopId" | "nationalityId" | "jobPositionId" | "departmentId" | "bankId", en: string, arabic: string, items: Option[], required: boolean, lookupType?: EmployeeLookupType) =>
    <div className="block text-sm font-medium">
      <label htmlFor={`employee-${key}`}>{t(en, arabic)}</label>
      {key === "nationalityId" && <input className={inputClass} type="search" aria-label={t("Search nationalities", "بحث الجنسيات")}
        placeholder={t("Search nationalities", "بحث الجنسيات")} value={nationalitySearch} onChange={(event) => setNationalitySearch(event.target.value)} />}
      <div className="flex items-end gap-2"><select id={`employee-${key}`} className={inputClass} required={required} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })}>
        <option value="">{t("Select", "اختر")}</option>
        {[...items].filter((item) => key !== "nationalityId" || item.id === form[key] ||
          `${item.nameEn} ${item.nameAr}`.toLocaleLowerCase().includes(nationalitySearch.trim().toLocaleLowerCase()))
          .sort((a, b) => (ar ? a.nameAr : a.nameEn).localeCompare(ar ? b.nameAr : b.nameEn, ar ? "ar" : "en"))
          .map((item) => <option key={item.id} value={item.id}>{ar ? item.nameAr : item.nameEn}{item.isActive === false ? t(" (inactive)", " (غير نشط)") : ""}</option>)}
      </select>
      {!manager && lookupType && <button type="button" className={`${buttonClass} shrink-0`} aria-label={`${t("Add", "إضافة")} ${t(en, arabic)}`}
        onClick={() => setLookup(lookupType)}>+ {t("Add", "إضافة")}</button>}</div>
    </div>;
  return <section>
    {lookup && <EmployeeLookupDialog type={lookup} onClose={() => setLookup(null)} onCreated={async (option) => {
      const response = await fetch("/api/employees/options", { cache: "no-store" });
      if (!response.ok) throw new Error(await responseError(response));
      const refreshed: EmployeeOptions = await response.json();
      const key = lookup === "nationalities" ? "nationalityId" : lookup === "job-positions" ? "jobPositionId" : "departmentId";
      setOptions(refreshed); setForm((current) => ({ ...current, [key]: option.id }));
      if (lookup === "nationalities") setNationalitySearch("");
      setLookup(null);
    }} />}
    <h1 className="mb-4 text-2xl font-bold">{id ? t("Edit employee", "تعديل الموظف") : t("Add employee", "إضافة موظف")}</h1>
    {manager && <p className="mb-4 text-muted">{t("Submitted for Admin approval & salary setup", "يُرسل لموافقة المسؤول وإعداد الراتب")}</p>}
    {error && <p role="alert" className="mb-4 text-status-danger">{employeeMessage(error, ar)}</p>}
    {options && <form onSubmit={submit} className="space-y-5">
      <fieldset className="rounded-xl border border-border bg-surface p-4"><legend className="font-semibold">{t("Basic information", "المعلومات الأساسية")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium">{t("Shop", "الفرع")}<select required className={inputClass} value={form.shopId} onChange={(event) => setForm({ ...form, shopId: event.target.value })}>
            <option value="">{t("Select shop", "اختر الفرع")}</option>{options.shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn} — VAT {shop.company.companySlot}</option>)}
          </select></label>
          {field("nameEn", "English name", "الاسم بالإنجليزية", true, "text", 200)}
          {field("nameAr", "Arabic name", "الاسم بالعربية", true, "text", 200)}
          {select("nationalityId", "Nationality", "الجنسية", options.nationalities, true, "nationalities")}
          {select("jobPositionId", "Job position", "المسمى الوظيفي", options.positions, true, "job-positions")}
          {select("departmentId", "Department", "القسم", options.departments, false, "departments")}
          {field("email", "Email", "البريد الإلكتروني", false, "email", 150)}
          {field("phoneCode", "Phone code", "رمز الهاتف", true, "text", 10)}
          {field("phone", "Phone", "الهاتف", true, "text", 25)}
        </div>
        {!options.positions.length && <p className="mt-3 text-status-warning">{t("An administrator must add a job position first.", "يجب على المسؤول إضافة مسمى وظيفي أولاً.")}</p>}
      </fieldset>
      <fieldset className="rounded-xl border border-border bg-surface p-4"><legend className="font-semibold">{t("Home Country / Passport Address", "عنوان الوطن / عنوان جواز السفر")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {hasLegacyAddress && <label className="block text-sm font-medium sm:col-span-2">{t("Existing address", "العنوان السابق")}
            <textarea className={inputClass} value={address.legacy} onChange={(event) => setAddress({ ...address, legacy: event.target.value })} /></label>}
          {addressFields.map((item) => <label key={item.key} className="block text-sm font-medium">{t(item.en, item.ar)}
            <input className={inputClass} maxLength={400} value={address[item.key]} onChange={(event) => setAddress({ ...address, [item.key]: event.target.value })} /></label>)}
          {field("passportZipCode", "PIN / Postal / Zip Code", "الرمز البريدي", false, "text", 20)}
        </div>
      </fieldset>
      <fieldset className="rounded-xl border border-border bg-surface p-4"><legend className="font-semibold">{t("Documents and expiry dates", "الوثائق وتواريخ الانتهاء")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {field("nationalIdNo", "Iqama / national ID number", "رقم الهوية / الإقامة", false, "text", 20)}
          {field("saudiIdExp", "ID expiry", "انتهاء الهوية", false, "date")}
          {field("baladiyaExp", "Health card expiry", "انتهاء البطاقة الصحية", false, "date")}
          {field("passportNo", "Passport number", "رقم الجواز", false, "text", 30)}
          {field("passportExp", "Passport expiry", "انتهاء الجواز", false, "date")}
          {documentFields.map((item) => <DocumentInput key={item.field} item={item}
            onChange={changePhoto} onError={photoError} />)}
        </div>
      </fieldset>
      <fieldset className="rounded-xl border border-border bg-surface p-4"><legend className="font-semibold">{t("Bank and contract", "البنك والعقد")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {select("bankId", "Bank", "البنك", options.banks, false)}
          {field("bankIban", "Saudi IBAN", "الآيبان السعودي", false, "text", 34)}
          <label className="text-sm">{t("Payment method", "طريقة الدفع")}<select className={inputClass} value={form.paymentMethod} onChange={(event) => setForm({ ...form, paymentMethod: event.target.value })}>
            <option value="WPS_BANK">{t("WPS bank", "البنك - حماية الأجور")}</option><option value="CASH">{t("Cash", "نقدًا")}</option>
          </select></label>
          <label className="text-sm">{t("Contract type", "نوع العقد")}<select className={inputClass} value={form.contractType} onChange={(event) => setForm({ ...form, contractType: event.target.value })}>
            <option value="FIXED_TERM">{t("Fixed term", "محدد المدة")}</option><option value="INDEFINITE">{t("Indefinite", "غير محدد المدة")}</option>
          </select></label>
        </div>
      </fieldset>
      <fieldset className="rounded-xl border border-border bg-surface p-4"><legend className="font-semibold">{t("External staff and care of", "الموظفون الخارجيون والرعاية")}</legend>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.isExternal} onChange={(event) => setForm({ ...form, isExternal: event.target.checked })} />{t("External staff", "موظف خارجي")}</label>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {form.isExternal && <>{field("extEmployerName", "External employer name", "اسم صاحب العمل الخارجي", true, "text", 200)}{field("extEmployerPhone", "External employer phone", "هاتف صاحب العمل الخارجي", true, "text", 30)}</>}
          {field("careOfDetails", "Care of details", "تفاصيل الرعاية", false, "text", 250)}{field("careOfPhone", "Care of phone", "هاتف الرعاية", false, "text", 30)}
        </div>
      </fieldset>
      <div className="flex gap-2"><button type="submit" className={`${buttonClass} bg-brand-gold text-brand-navy`} disabled={busy || Object.values(pending).some(Boolean)}>{busy ? t("Saving...", "جارٍ الحفظ...") : t("Save", "حفظ")}</button>
        <button type="button" className={buttonClass} disabled={busy} onClick={() => router.push(manager ? "/" : "/employees")}>{t("Cancel", "إلغاء")}</button></div>
    </form>}
  </section>;
}
