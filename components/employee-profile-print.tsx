"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { responseError } from "@/components/company-shared";
import { employeeStatus } from "@/components/employee-shared";
import type { AdminDossierRecord } from "@/lib/employees";
import type { JsonSafe } from "@/lib/serialize";
import type { Transfer } from "@/components/transfer-shared";
import { PrintInfoCard, PrintLayout } from "@/components/print-layout";
import { EmployeeProfileOptions } from "@/components/print-options-dialog";
import { profileSelection, type ProfileSelection } from "@/lib/employee-profile";
import { addressFields, parsePassportAddress } from "@/lib/passport-address";
import { printPageRule, printTimestamp } from "@/lib/print";

type Profile = JsonSafe<AdminDossierRecord> & { grossSalary: string };
type Data = { employee: Profile; history: Transfer[] };
type Row = { label: string; value: string };

export function EmployeeProfilePrint({ id, onClose }: { id: string; onClose: () => void }) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [data, setData] = useState<Data | null>(null);
  const [selection, setSelection] = useState<ProfileSelection>(() => profileSelection("default", false));
  const [error, setError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    fetch(`/api/employees/${encodeURIComponent(id)}/profile`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response));
        return response.json() as Promise<Data>;
      })
      .then((result) => { setData(result); setSelection(profileSelection("default", result.employee.isExternal)); })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) { console.error("Could not load employee profile:", cause); setError("LOAD_FAILED"); }
      });
    return () => { active.current = false; controller.abort(); };
  }, [id]);

  async function print() {
    const layout = root.current?.querySelector("[data-employee-profile]");
    if (!layout) { setError("PRINT_FAILED"); return; }
    try {
      await Promise.all(Array.from(layout.querySelectorAll("img")).map((image) => image.decode()));
    } catch (cause) {
      console.error("Could not load profile images:", cause);
      if (active.current) setError("IMAGE_FAILED");
      return;
    }
    if (!active.current) return;
    const others = Array.from(document.querySelectorAll("[data-print-layout]:not([data-employee-profile])"));
    others.forEach((element) => element.setAttribute("data-print-excluded", ""));
    const style = document.createElement("style");
    style.textContent = printPageRule("portrait");
    document.head.appendChild(style);
    layout.querySelectorAll("[data-print-timestamp]").forEach((element) => { element.textContent = printTimestamp(language); });
    const cleanup = () => {
      others.forEach((element) => element.removeAttribute("data-print-excluded"));
      style.remove();
      window.removeEventListener("afterprint", cleanup);
      onClose();
    };
    window.addEventListener("afterprint", cleanup);
    setDialogOpen(false);
    try { window.print(); }
    catch (cause) {
      console.error("Could not print employee profile:", cause);
      others.forEach((element) => element.removeAttribute("data-print-excluded"));
      style.remove();
      window.removeEventListener("afterprint", cleanup);
      setDialogOpen(true);
      setError("PRINT_FAILED");
    }
  }

  const employee = data?.employee;
  const display = (value: string | null | undefined) => value || "—";
  const date = (value: string | null | undefined) => value ? value.slice(0, 10) : "—";
  const name = (value: { nameEn: string; nameAr: string } | null) => value ? (ar ? value.nameAr : value.nameEn) : "—";
  const fields: Row[] = employee ? [
    ...(selection.position ? [{ label: t("Position", "المسمى الوظيفي"), value: name(employee.jobPosition) }] : []),
    ...(selection.department ? [{ label: t("Department", "القسم"), value: name(employee.department) }] : []),
    ...(selection.mobile ? [{ label: t("Mobile", "رقم الجوال"), value: employee.phone }] : []),
    ...(selection.email ? [{ label: t("Email", "البريد الإلكتروني"), value: display(employee.email) }] : []),
    ...(selection.nationality ? [{ label: t("Nationality", "الجنسية"), value: name(employee.nationality) }] : []),
    ...(selection.contract ? [
      { label: t("Joining date", "تاريخ الالتحاق"), value: date(employee.joiningDate) },
      { label: t("Contract type", "نوع العقد"), value: employee.contractType === "FIXED_TERM" ? t("Fixed term", "محدد المدة") : employee.contractType === "INDEFINITE" ? t("Indefinite", "غير محدد المدة") : employee.contractType },
    ] : []),
  ] : [];
  const address = parsePassportAddress(employee?.passportAddress);
  const addressRows: Row[] = [
    ...(address.legacy ? [{ label: t("Address", "العنوان"), value: address.legacy }] : []),
    ...addressFields.filter((field) => address[field.key]).map((field) => ({ label: t(field.en, field.ar), value: address[field.key] })),
    ...(employee?.passportZipCode ? [{ label: t("Postal code", "الرمز البريدي"), value: employee.passportZipCode }] : []),
  ];
  const docs = employee ? [
    { title: t("Iqama", "الإقامة"), url: employee.saudiIdImgUrl },
    { title: t("Medical card", "البطاقة الصحية"), url: employee.baladiyaImgUrl },
    { title: t("Passport", "جواز السفر"), url: employee.passportImgUrl },
  ].filter((doc) => doc.url) : [];
  const rows = (items: Row[]) => <dl>{items.map((item, index) => <div key={`${item.label}-${index}`}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>;
  const card = (title: string, items: Row[]) => <PrintInfoCard title={title}>{rows(items.length ? items : [{ label: title, value: "—" }])}</PrintInfoCard>;
  return <>
    {!data && <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 print:hidden"><div className="rounded-xl border border-border bg-surface p-6 text-foreground">
      <p role={error ? "alert" : "status"}>{error ? t("Could not load the employee profile.", "تعذر تحميل ملف الموظف.") : t("Loading...", "جارٍ التحميل...")}</p>
      {error && <button type="button" className="mt-3 underline" onClick={onClose}>{t("Close", "إغلاق")}</button>}
    </div></div>}
    {data && dialogOpen && <>
      <EmployeeProfileOptions language={language} external={data.employee.isExternal} selection={selection} onChange={setSelection} onPrint={() => void print()} onClose={onClose} />
      {error && <div role="alert" className="fixed bottom-4 end-4 z-[60] rounded border border-status-danger bg-surface p-3 text-status-danger">{error === "IMAGE_FAILED" ? t("Could not load an image for printing.", "تعذر تحميل صورة للطباعة.") : t("Could not print the profile.", "تعذرت طباعة الملف.")}</div>}
    </>}
    {employee && <div ref={root} className="print-only employee-profile-print">
      <PrintLayout profile company={employee.shop.company} companyHeaders={selection.header} title={t("Employee Profile", "ملف الموظف")}
        reference={employee.empCode} signatures={selection.signatures}
        signatureLabels={[t("Prepared By", "أعده"), t("Employee Signature", "توقيع الموظف"), t("Approved By", "اعتمده")]}
        appendix={selection.images && docs.length > 0 ? <section className="employee-profile-attachments">
          <h2>{t("Attached document images", "صور الوثائق المرفقة")}</h2><div className="print-attachments">
            {docs.map((doc) => <figure key={doc.title}><Image src={doc.url!} alt={doc.title} width={1000} height={700} unoptimized loading="eager" /><figcaption>{doc.title}</figcaption></figure>)}
          </div></section> : undefined}>
        <div className="print-identity"><div><strong>{employee.nameEn} / <span lang="ar" dir="rtl">{employee.nameAr}</span></strong>
          <p>{employee.empCode}</p><p>{employee.shop.shopCode} — {name(employee.shop)}</p><p>{employeeStatus(employee.employmentStatus, ar)}</p></div>
          {selection.photo && employee.photoUrl && <Image src={employee.photoUrl} width={96} height={112} loading="eager" unoptimized alt={t("Employee photo", "صورة الموظف")} />}</div>
        <div className="employee-profile-cards">
          {fields.length > 0 && card(t("Employment & contact details", "العمل والاتصال"), fields)}
          {selection.documents && card(t("Documents & expiry dates", "الوثائق وتواريخ الانتهاء"), [
            { label: t("Iqama number", "رقم الإقامة"), value: display(employee.nationalIdNo) },
            { label: t("Iqama expiry", "انتهاء الإقامة"), value: date(employee.saudiIdExp) },
            { label: t("Medical card expiry", "انتهاء البطاقة الصحية"), value: date(employee.baladiyaExp) },
            { label: t("Passport number", "رقم الجواز"), value: display(employee.passportNo) },
            { label: t("Passport expiry", "انتهاء الجواز"), value: date(employee.passportExp) },
          ])}
          {selection.address && card(t("Home address", "العنوان المنزلي"), addressRows)}
          {selection.salary && card(t("Salary & allowances", "تفاصيل الراتب"), [
            { label: t("Basic salary", "الراتب الأساسي"), value: `${employee.basicSalary} SAR` },
            { label: t("Housing allowance", "بدل السكن"), value: `${employee.housingAllowance} SAR` },
            { label: t("Transport allowance", "بدل النقل"), value: `${employee.transportAllowance} SAR` },
            { label: t("Other allowances", "البدلات الأخرى"), value: `${employee.otherAllowances} SAR` },
            { label: t("Gross salary", "إجمالي الراتب"), value: `${employee.grossSalary} SAR` },
            { label: t("GOSI applicable", "خاضع للتأمينات"), value: employee.gosiApplicable ? t("Yes", "نعم") : t("No", "لا") },
          ])}
          {selection.bank && card(t("Bank & payment", "البنك وطريقة الدفع"), [
            { label: t("Bank", "البنك"), value: name(employee.bank) }, { label: "IBAN", value: display(employee.bankIban) },
            { label: t("Payment method", "طريقة الدفع"), value: employee.paymentMethod === "WPS_BANK" ? t("WPS bank", "البنك - حماية الأجور") : employee.paymentMethod === "CASH" ? t("Cash", "نقدًا") : employee.paymentMethod },
          ])}
          {selection.external && employee.isExternal && card(t("External staff & care of", "بيانات الموظف الخارجي"), [
            { label: t("Employer", "صاحب العمل"), value: display(employee.extEmployerName) },
            { label: t("Employer phone", "هاتف صاحب العمل"), value: display(employee.extEmployerPhone) },
            { label: t("Care of", "تفاصيل الرعاية"), value: display(employee.careOfDetails) },
            { label: t("Care of phone", "هاتف الرعاية"), value: display(employee.careOfPhone) },
          ])}
          {selection.history && card(t("Transfer history", "سجل التنقلات"), data.history.map((item) => ({
            label: date(item.effectiveDate), value: `${name(item.fromShop)} → ${name(item.toShop)} · ${employeeStatus(item.newStatus ?? "", ar)}${item.remarks ? ` · ${item.remarks}` : ""}`,
          })))}
        </div>
      </PrintLayout>
    </div>}
  </>;
}
