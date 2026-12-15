"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass, responseError } from "@/components/company-shared";
import { DocumentCropper } from "@/components/DocumentCropper";
import { DocumentCard } from "@/components/document-card";
import { LockedId } from "@/components/locked-id";
import { documentFields, employeeMessage } from "@/components/employee-shared";
import { EmployeeLookupDialog } from "@/components/employee-lookup-dialog";
import type { EmployeeLookupType } from "@/components/employee-lookup-dialog";
import type { DocumentField, Employee, EmployeeOptions, Option } from "@/components/employee-shared";
import { addressFields, emptyPassportAddress, parsePassportAddress, serializePassportAddress } from "@/lib/passport-address";
import { digitsOnly, isSaudiMobile, pasteDigits } from "@/lib/input-format";

const initial = {
  shopId: "", nameEn: "", nameAr: "", nationalityId: "", jobPositionId: "", departmentId: "", email: "",
  phoneCode: "+966", phone: "", passportZipCode: "", nationalIdNo: "", saudiIdExp: "",
  baladiyaExp: "", passportNo: "", passportExp: "", bankId: "", bankIban: "", paymentMethod: "WPS_BANK",
  contractType: "FIXED_TERM", isExternal: false, extEmployerName: "", extEmployerPhone: "", careOfDetails: "", careOfPhone: "",
  joiningDate: "", isSaudiNational: false, gosiWageOverride: "", gosiExcluded: false, bankShortCode: "",
};
type Form = typeof initial;
type Photos = Partial<Record<DocumentField, File>>;

function NationalityCombobox({ items, value, ar, onChange }: { items: Option[]; value: string; ar: boolean; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState<string | null>(null), [active, setActive] = useState(0);
  const listId = useId(), list = useRef<HTMLUListElement>(null);
  const selected = items.find((item) => item.id === value);
  const matches = [...items].filter((item) => !query || `${item.nameEn} ${item.nameAr}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .sort((a, b) => (ar ? a.nameAr : a.nameEn).localeCompare(ar ? b.nameAr : b.nameEn, ar ? "ar" : "en"));
  const highlighted = Math.min(active, Math.max(matches.length - 1, 0));
  useEffect(() => {
    const container = list.current, option = container?.children[highlighted];
    if (!open || !container || !(option instanceof HTMLElement)) return;
    const bounds = container.getBoundingClientRect(), item = option.getBoundingClientRect();
    if (item.top < bounds.top) container.scrollTop -= bounds.top - item.top;
    else if (item.bottom > bounds.bottom) container.scrollTop += item.bottom - bounds.bottom;
  }, [open, highlighted]);
  function choose(item: Option) { onChange(item.id); setQuery(null); setOpen(false); }
  return <div className="relative min-w-0 flex-1">
    <input id="employee-nationalityId" role="combobox" className={inputClass} required autoComplete="off"
      aria-autocomplete="list" aria-expanded={open} aria-controls={listId}
      aria-activedescendant={open && matches[highlighted] ? `${listId}-${matches[highlighted].id}` : undefined}
      value={query ?? (selected ? (ar ? selected.nameAr : selected.nameEn) : "")}
      onFocus={() => { setOpen(true); setActive(0); }}
      onClick={() => setOpen(true)}
      onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); onChange(""); }}
      onBlur={() => { setOpen(false); setQuery(null); }}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setOpen(true);
          setActive((current) => event.key === "ArrowDown" ? Math.min(current + (open ? 1 : 0), Math.max(matches.length - 1, 0)) : Math.max(current - 1, 0));
        } else if (event.key === "Enter" && open && matches[highlighted]) {
          event.preventDefault(); choose(matches[highlighted]);
        } else if (event.key === "Escape" && open) { event.preventDefault(); setOpen(false); setQuery(null); }
      }} />
    {open && <ul ref={list} id={listId} role="listbox" className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-border bg-surface py-1 shadow-lg">
      {matches.map((item, index) => <li id={`${listId}-${item.id}`} key={item.id} role="option" aria-selected={item.id === value}
        className={`cursor-pointer px-3 py-2 ${index === highlighted ? "bg-brand-gold text-brand-navy" : "hover:bg-background"}`}
        onMouseDown={(event) => event.preventDefault()} onMouseMove={() => setActive(index)} onClick={() => choose(item)}>{ar ? item.nameAr : item.nameEn}</li>)}
      {!matches.length && <li className="px-3 py-2 text-muted">{ar ? "لا توجد نتائج" : "No results"}</li>}
    </ul>}
  </div>;
}

function DocumentInput({ item, photo, url, onChange, onRemove, onError }: { item: typeof documentFields[number]; photo?: File; url?: string | null; onChange: (field: DocumentField, file: File | null, pending: boolean) => void; onRemove: (field: DocumentField) => void; onError: (field: DocumentField, message: string) => void }) {
  const { language } = useLanguage();
  const [file, setFile] = useState<File | null>(null);
  const crop = useCallback((value: File | null) => onChange(item.field, value, !value), [item.field, onChange]);
  const fail = useCallback((message: string) => onError(item.field, message), [item.field, onError]);
  function choose(next: File | null) {
    onChange(item.field, null, Boolean(next)); setFile(null);
    if (next && (next.size === 0 || next.size > 5 * 1024 * 1024)) { fail("FILE_TOO_LARGE"); return; }
    if (next && !["image/png", "image/jpeg", "image/webp"].includes(next.type)) { fail("INVALID_IMAGE_TYPE"); return; }
    setFile(next);
  }
  return <div className="space-y-2">
    <DocumentCard label={language === "ar" ? item.ar : item.en} file={photo} url={url} onChoose={choose}
      onRemove={() => { setFile(null); onRemove(item.field); }} />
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
  const [options, setOptions] = useState<EmployeeOptions | null>(null);
  const [employeeId, setEmployeeId] = useState(id);
  const [code, setCode] = useState("");
  const [documents, setDocuments] = useState<Partial<Record<DocumentField, string | null>>>({});
  const [removed, setRemoved] = useState<Partial<Record<DocumentField, boolean>>>({});
  const [photos, setPhotos] = useState<Photos>({});
  const [pending, setPending] = useState<Partial<Record<DocumentField, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changePhoto = useCallback((field: DocumentField, file: File | null, waiting: boolean) => {
    setPhotos((current) => ({ ...current, [field]: file ?? undefined }));
    setPending((current) => ({ ...current, [field]: waiting }));
    if (file) setRemoved((current) => ({ ...current, [field]: false }));
  }, []);
  const photoError = useCallback((field: DocumentField, code: string) => {
    setPending((current) => ({ ...current, [field]: false })); setError(code);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const [opts, employee, preview] = await Promise.all([
        fetch("/api/employees/options", { cache: "no-store", signal: controller.signal }),
        id ? fetch(`/api/employees/${id}`, { cache: "no-store", signal: controller.signal }) : Promise.resolve(null),
        !id ? fetch("/api/employees/preview-code", { cache: "no-store", signal: controller.signal }) : Promise.resolve(null),
      ]);
      if (!opts.ok) throw new Error(await responseError(opts));
      if (employee && !employee.ok) throw new Error(await responseError(employee));
      if (preview && !preview.ok) throw new Error(await responseError(preview));
      const result: EmployeeOptions = await opts.json();
      const record: Employee | null = employee ? await employee.json() : null;
      const next: { code: string } | null = preview ? await preview.json() : null;
      return { result, record, next };
    };
    load().then(({ result, record, next }) => {
      if (controller.signal.aborted) return;
      setOptions(result);
      setCode(record?.empCode ?? next?.code ?? "");
      if (record) {
        setDocuments(Object.fromEntries(documentFields.map(({ field }) => [field, record[field]])));
        const parsed = parsePassportAddress(record.passportAddress);
        setAddress(parsed); setHasLegacyAddress(Boolean(parsed.legacy));
        setForm({
        shopId: record.shopId, nameEn: record.nameEn, nameAr: record.nameAr, nationalityId: record.nationalityId,
        jobPositionId: record.jobPositionId, departmentId: record.departmentId ?? "", email: record.email ?? "",
        phoneCode: record.phoneCode, phone: record.phone,
        passportZipCode: record.passportZipCode ?? "", nationalIdNo: record.nationalIdNo ?? "",
        saudiIdExp: record.saudiIdExp?.slice(0, 10) ?? "", baladiyaExp: record.baladiyaExp?.slice(0, 10) ?? "",
        passportNo: record.passportNo ?? "", passportExp: record.passportExp?.slice(0, 10) ?? "", bankId: record.bankId ?? "",
        bankIban: record.bankIban ?? "", paymentMethod: record.paymentMethod, contractType: record.contractType,
        isExternal: record.isExternal, extEmployerName: record.extEmployerName ?? "", extEmployerPhone: record.extEmployerPhone ?? "",
        careOfDetails: record.careOfDetails ?? "", careOfPhone: record.careOfPhone ?? "",
        joiningDate: record.joiningDate?.slice(0,10) ?? "", isSaudiNational: record.isSaudiNational ?? false,
        gosiWageOverride: record.gosiWageOverride ?? "", gosiExcluded: record.gosiExcluded ?? false,
        bankShortCode: record.bankShortCode ?? "",
        });
      }
    }).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load employee form:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); } });
    return () => controller.abort();
  }, [id]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const passportAddress = serializePassportAddress(address);
    if (passportAddress.trim().length > 5000) { setError("ADDRESS_TOO_LONG"); setBusy(false); return; }
    if (!form.nationalityId) { setError("INVALID_REFERENCE"); setBusy(false); return; }
    if (!isSaudiMobile(form.phone) || (form.isExternal && [form.extEmployerPhone, form.careOfPhone].some((value) => value && !isSaudiMobile(value)))) { setError("INVALID_PHONE"); setBusy(false); return; }
    if (form.nationalIdNo && !isSaudiMobile(form.nationalIdNo)) { setError("INVALID_IQAMA"); setBusy(false); return; }
    let saved = false;
    try {
      const { bankId, bankIban, bankShortCode, paymentMethod, joiningDate, isSaudiNational, gosiWageOverride, gosiExcluded, ...managerForm } = form;
      const response = await fetch(employeeId ? `/api/employees/${employeeId}` : "/api/employees", {
        method: employeeId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(manager ? managerForm : { ...managerForm, bankId, bankIban, bankShortCode, paymentMethod, joiningDate, isSaudiNational, gosiWageOverride, gosiExcluded }), passportAddress }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const employee: Employee = await response.json();
      saved = true; setEmployeeId(employee.id); setCode(employee.empCode);
      for (const [field, shouldRemove] of Object.entries(removed)) {
        if (!shouldRemove) continue;
        const deletion = await fetch("/api/employees/upload-doc", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ employeeId: employee.id, field }) });
        if (!deletion.ok) throw new Error(await responseError(deletion));
        setRemoved((current) => ({ ...current, [field]: false }));
        setDocuments((current) => ({ ...current, [field]: null }));
      }
      for (const [field, file] of Object.entries(photos)) {
        if (!file) continue;
        const data = new FormData(); data.append("employeeId", employee.id); data.append("field", field); data.append("file", file);
        const upload = await fetch("/api/employees/upload-doc", { method: "POST", body: data });
        if (!upload.ok) throw new Error(await responseError(upload));
        const updated: Employee = await upload.json();
        setDocuments((current) => ({ ...current, [field]: updated[field as DocumentField] }));
        setPhotos((current) => ({ ...current, [field]: undefined }));
      }
      router.push(manager ? "/" : "/employees"); router.refresh();
    } catch (cause) {
      console.error("Could not save employee:", cause);
      setError(saved ? "UPLOAD_FAILED" : cause instanceof Error ? cause.message : "SERVER_ERROR");
    } finally { setBusy(false); }
  }
  const field = (key: keyof Form, en: string, arabic: string, required = false, type = "text", max?: number) => {
    const digits = ["phone", "extEmployerPhone", "careOfPhone", "nationalIdNo", "passportZipCode"].includes(key);
    const exact = key !== "passportZipCode" && digits;
    return (
    <label className="block text-sm font-medium">{t(en, arabic)}
      <input className={inputClass} type={digits ? "tel" : type} inputMode={digits ? "numeric" : undefined} pattern={digits ? "[0-9]*" : undefined} required={required} maxLength={exact ? 10 : max} value={typeof form[key] === "string" ? form[key] : ""}
        onPaste={digits ? (event) => pasteDigits(event, exact ? 10 : (max ?? 20), (value) => setForm({ ...form, [key]: value })) : undefined}
        onChange={(event) => setForm({ ...form, [key]: digits ? digitsOnly(event.target.value, exact ? 10 : (max ?? 20)) : event.target.value })} />
    </label>);
  };
  const select = (key: "shopId" | "jobPositionId" | "departmentId" | "bankId", en: string, arabic: string, items: Option[], required: boolean, lookupType?: EmployeeLookupType) =>
    <div className="block text-sm font-medium">
      <label htmlFor={`employee-${key}`}>{t(en, arabic)}</label>
      <div className="flex items-end gap-2"><select id={`employee-${key}`} className={inputClass} required={required} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })}>
        <option value="">{t("Select", "اختر")}</option>
        {[...items].sort((a, b) => (ar ? a.nameAr : a.nameEn).localeCompare(ar ? b.nameAr : b.nameEn, ar ? "ar" : "en"))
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
      setLookup(null);
    }} />}
    <h1 className="mb-4 text-2xl font-bold">{id ? t("Edit employee", "تعديل الموظف") : t("Add employee", "إضافة موظف")}</h1>
    {error && <p role="alert" className="mb-4 text-status-danger">{employeeMessage(error, ar)}</p>}
    {options && <form onSubmit={submit} className="space-y-5">
      <fieldset className="rounded-xl border border-border bg-surface p-4"><legend className="font-semibold">{t("Basic information", "المعلومات الأساسية")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <LockedId label={t("Employee ID", "معرّف الموظف")} code={code} />
          <label className="text-sm font-medium">{t("Shop", "الفرع")}<select required className={inputClass} value={form.shopId} onChange={(event) => setForm({ ...form, shopId: event.target.value })}>
            <option value="">{t("Select shop", "اختر الفرع")}</option>{options.shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn} — {ar ? shop.company.nameAr : shop.company.nameEn}</option>)}
          </select></label>
          {field("nameEn", "English name", "الاسم بالإنجليزية", true, "text", 200)}
          {field("nameAr", "Arabic name", "الاسم بالعربية", true, "text", 200)}
          <div className="text-sm font-medium"><label htmlFor="employee-nationalityId">{t("Nationality", "الجنسية")}</label>
            <div className="flex items-end gap-2"><NationalityCombobox items={options.nationalities} value={form.nationalityId} ar={ar} onChange={(value) => setForm((current) => ({ ...current, nationalityId: value }))} />
              {!manager && <button type="button" className={`${buttonClass} shrink-0`} aria-label={t("Add Nationality", "إضافة الجنسية")} onClick={() => setLookup("nationalities")}>+ {t("Add", "إضافة")}</button>}
            </div></div>
          {select("jobPositionId", "Job position", "المسمى الوظيفي", options.positions, true, "job-positions")}
          {select("departmentId", "Department", "القسم", options.departments, false, "departments")}
          {field("email", "Email", "البريد الإلكتروني", false, "email", 150)}
          {field("phoneCode", "Phone code", "رمز الهاتف", true, "text", 10)}
          {field("phone", "Mobile", "الجوال", true, "tel", 10)}
        </div>
        {!options.positions.length && <p className="mt-3 text-status-warning">{t("An administrator must add a job position first.", "يجب على المسؤول إضافة مسمى وظيفي أولاً.")}</p>}
      </fieldset>
      <fieldset className="rounded-xl border border-border bg-surface p-4"><legend className="font-semibold">{t("Home Address", "العنوان المنزلي")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {hasLegacyAddress && <label className="block text-sm font-medium sm:col-span-2">{t("Existing address", "العنوان السابق")}
            <textarea className={inputClass} value={address.legacy} onChange={(event) => setAddress({ ...address, legacy: event.target.value })} /></label>}
          {addressFields.map((item) => <label key={item.key} className="block text-sm font-medium">{t(item.en, item.ar)}
            <input className={inputClass} type={item.key === "emergencyPhone" ? "tel" : "text"} inputMode={item.key === "emergencyPhone" ? "numeric" : undefined}
              pattern={item.key === "emergencyPhone" ? "[0-9]*" : undefined} maxLength={item.key === "emergencyPhone" ? 15 : 400} value={address[item.key]}
              onPaste={item.key === "emergencyPhone" ? (event) => pasteDigits(event, 15, (value) => setAddress({ ...address, [item.key]: value })) : undefined}
              onChange={(event) => setAddress({ ...address, [item.key]: item.key === "emergencyPhone" ? digitsOnly(event.target.value, 15) : event.target.value })} /></label>)}
          {field("passportZipCode", "PIN / Postal / Zip Code", "الرمز البريدي", false, "text", 20)}
        </div>
      </fieldset>
      <fieldset className="rounded-xl border border-border bg-surface p-4"><legend className="font-semibold">{t("Documents and expiry dates", "الوثائق وتواريخ الانتهاء")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {field("nationalIdNo", "Iqama No", "رقم الإقامة", false, "tel", 10)}
          {field("saudiIdExp", "Iqama expiry date", "تاريخ انتهاء الإقامة", false, "date")}
          <div className="flex items-center rounded-lg border border-border bg-background px-3 text-sm font-medium">{t("Medical card", "البطاقة الصحية")}</div>
          {field("baladiyaExp", "Medical card expiry date", "تاريخ انتهاء البطاقة الصحية", false, "date")}
          {field("passportNo", "Passport number", "رقم الجواز", false, "text", 30)}
          {field("passportExp", "Passport expiry", "انتهاء الجواز", false, "date")}
        </div>
      </fieldset>
      <fieldset className="rounded-xl border border-border bg-surface p-4"><legend className="font-semibold">{t("Images", "الصور")}</legend>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{documentFields.map((item) => <DocumentInput key={item.field} item={item} photo={photos[item.field]}
          url={removed[item.field] ? null : documents[item.field]} onChange={changePhoto} onError={photoError}
          onRemove={(field) => { setPhotos((current) => ({ ...current, [field]: undefined })); setPending((current) => ({ ...current, [field]: false })); setRemoved((current) => ({ ...current, [field]: true })); }} />)}</div>
      </fieldset>
      {!manager && <fieldset className="rounded-xl border border-border bg-surface p-4"><legend className="font-semibold">{t("Bank details", "البيانات البنكية")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {select("bankId", "Bank", "البنك", options.banks, false)}
          {field("bankIban", "Saudi IBAN", "الآيبان السعودي", false, "text", 34)}
          {field("bankShortCode", "Bank short code", "رمز البنك المختصر", false, "text", 20)}
        </div>
      </fieldset>}
      <fieldset className="rounded-xl border border-border bg-surface p-4"><legend className="font-semibold">{t("Contract", "العقد")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {!manager && <label className="text-sm">{t("Payment method", "طريقة الدفع")}<select className={inputClass} value={form.paymentMethod} onChange={(event) => setForm({ ...form, paymentMethod: event.target.value })}>
            <option value="WPS_BANK">{t("WPS bank", "البنك - حماية الأجور")}</option><option value="CASH">{t("Cash", "نقدًا")}</option>
          </select></label>}
          <label className="text-sm">{t("Contract type", "نوع العقد")}<select className={inputClass} value={form.contractType} onChange={(event) => setForm({ ...form, contractType: event.target.value })}>
            <option value="FIXED_TERM">{t("Fixed term", "محدد المدة")}</option><option value="INDEFINITE">{t("Indefinite", "غير محدد المدة")}</option>
          </select></label>
          {!manager && <>{field("joiningDate", "Joining date", "تاريخ الالتحاق", false, "date")}
          {field("gosiWageOverride", "GOSI wage override", "تعويض أجر التأمينات", false, "text")}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isSaudiNational} onChange={(e)=>setForm({...form,isSaudiNational:e.target.checked})}/>{t("Saudi national","مواطن سعودي")}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.gosiExcluded} onChange={(e)=>setForm({...form,gosiExcluded:e.target.checked})}/>{t("GOSI excluded","مستثنى من التأمينات")}</label></>}
        </div>
      </fieldset>
      <fieldset className="rounded-xl border border-border bg-surface p-4">
        <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={form.isExternal} onChange={(event) => setForm({ ...form, isExternal: event.target.checked })} />{t("External staff", "موظف خارجي")}</label>
        {form.isExternal && <div className="mt-3 grid gap-4 rounded-lg border border-border bg-background p-4 sm:grid-cols-2">
          {field("extEmployerName", "External employer name", "اسم صاحب العمل الخارجي", true, "text", 200)}{field("extEmployerPhone", "External employer phone", "هاتف صاحب العمل الخارجي", true, "tel", 10)}
          {field("careOfDetails", "Care of details", "تفاصيل الرعاية", false, "text", 250)}{field("careOfPhone", "Care of phone", "هاتف الرعاية", false, "text", 30)}
        </div>}
      </fieldset>
      <div className="flex gap-2"><button type="submit" className={`${buttonClass} bg-brand-gold text-brand-navy`} disabled={busy || !code || Object.values(pending).some(Boolean)}>{busy ? t("Saving...", "جارٍ الحفظ...") : t("Save", "حفظ")}</button>
        <button type="button" className={buttonClass} disabled={busy} onClick={() => router.push(manager ? "/" : "/employees")}>{t("Cancel", "إلغاء")}</button></div>
    </form>}
  </section>;
}
