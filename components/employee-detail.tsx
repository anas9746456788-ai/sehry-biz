"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, responseError } from "@/components/company-shared";
import { EmployeeActionDialog, salaryFields } from "@/components/employee-action";
import type { EmployeeAction } from "@/components/employee-action";
import { employeeMessage, employeeStatus } from "@/components/employee-shared";
import type { AdminDossier, EmployeeDossier } from "@/components/employee-shared";
import { PrintInfoCard, PrintLayout } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { TransferDialog, TransferTable } from "@/components/transfer-shared";
import type { Transfer } from "@/components/transfer-shared";
import { useRouter } from "next/navigation";
import { addressFields, formatPassportAddress, parsePassportAddress } from "@/lib/passport-address";
import { EmployeeProfilePrint } from "@/components/employee-profile-print";

type Row = { label: string; value: string; direction?: "ltr" };
type Section = { title: string; rows: Row[] };
type Document = { label: string; url: string | null; expiry: string | null };

function Lightbox({ document, onClose }: { document: Document; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { language } = useLanguage();
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); onClose(); }}
    className="m-auto max-h-[95vh] max-w-[95vw] overflow-auto rounded-xl border border-brand-gold bg-surface p-4 text-foreground backdrop:bg-black/70">
    <div className="mb-3 flex items-center justify-between gap-4"><h2 className="font-bold">{document.label}</h2>
      <button type="button" className={buttonClass} onClick={onClose}>{language === "ar" ? "إغلاق" : "Close"}</button></div>
    {document.url && <Image src={document.url} alt={document.label} width={1476} height={1039} unoptimized className="h-auto max-h-[80vh] w-auto max-w-full object-contain" />}
  </dialog>;
}

export function EmployeeDetail({ id, admin, finance = admin }: { id: string; admin: boolean; finance?: boolean }) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [employee, setEmployee] = useState<EmployeeDossier | AdminDossier | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [includeSalary, setIncludeSalary] = useState(false);
  const [action, setAction] = useState<EmployeeAction | null>(null);
  const [zoom, setZoom] = useState<Document | null>(null);
  const [transfer, setTransfer] = useState(false);
  const [history, setHistory] = useState<Transfer[] | null>(null);
  const [copyStatus, setCopyStatus] = useState<"copied" | "error" | null>(null);
  const [profilePrint, setProfilePrint] = useState(false);
  const router = useRouter();
  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`/api/employees/${encodeURIComponent(id)}`, { cache: "no-store", signal });
    if (!response.ok) throw new Error(await responseError(response));
    return await response.json() as EmployeeDossier | AdminDossier;
  }, [id]);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then((result) => { if (!controller.signal.aborted) setEmployee(result); }).catch((cause: unknown) => {
      if (!controller.signal.aborted) { console.error("Could not load employee dossier:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [load]);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/employees/${encodeURIComponent(id)}/transfers`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => { if (!response.ok) throw new Error(await responseError(response)); return response.json() as Promise<Transfer[]>; })
      .then(setHistory).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load transfer history:", cause); setError("SERVER_ERROR"); } });
    return () => controller.abort();
  }, [id]);
  const salary = finance && employee && "grossSalary" in employee ? employee : null;
  const display = (value: string | null | undefined) => value || "—";
  const date = (value: string | null | undefined) => value ? value.slice(0, 10) : "—";
  const name = (value: { nameEn: string; nameAr: string } | null) => value ? `${value.nameEn} / ${value.nameAr}` : "—";
  const passportAddress = parsePassportAddress(employee?.passportAddress);
  const sections: Section[] = employee ? [
    { title: t("Personal and contact", "المعلومات الشخصية والاتصال"), rows: [
      { label: t("Employee code", "رمز الموظف"), value: employee.empCode, direction: "ltr" },
      { label: t("English name", "الاسم بالإنجليزية"), value: employee.nameEn },
      { label: t("Arabic name", "الاسم بالعربية"), value: employee.nameAr },
      { label: t("Shop", "الفرع"), value: `${employee.shop.shopCode} — ${name(employee.shop)}` },
      { label: t("VAT company", "الشركة الضريبية"), value: ar ? employee.shop.company.nameAr : employee.shop.company.nameEn },
      { label: t("Nationality", "الجنسية"), value: name(employee.nationality) },
      { label: t("Job position", "المسمى الوظيفي"), value: name(employee.jobPosition) },
      { label: t("Department", "القسم"), value: name(employee.department) },
      { label: t("Email", "البريد الإلكتروني"), value: display(employee.email) },
      { label: t("Phone", "الهاتف"), value: `${employee.phoneCode} ${employee.phone}`, direction: "ltr" },
      { label: t("National ID / Iqama number", "رقم الهوية / الإقامة"), value: display(employee.nationalIdNo), direction: "ltr" },
      { label: t("Joining date", "تاريخ الالتحاق"), value: date(employee.joiningDate) },
      { label: t("Passport number", "رقم الجواز"), value: display(employee.passportNo), direction: "ltr" },
      { label: t("Approval status", "حالة الموافقة"), value: employeeStatus(employee.approvalStatus, ar) },
      { label: t("Employment status", "الحالة الوظيفية"), value: employeeStatus(employee.employmentStatus, ar) },
      { label: t("Submitted by", "مقدم الطلب"), value: display(employee.submitterName) },
      { label: t("Reviewed by", "راجع الطلب"), value: display(employee.approverName) },
      { label: t("Reviewed on", "تاريخ المراجعة"), value: date(employee.approvedAt) },
      ...(employee.rejectionReason ? [{ label: t("Rejection reason", "سبب الرفض"), value: employee.rejectionReason }] : []),
    ] },
    { title: t("Home Address", "العنوان المنزلي"), rows: [
      ...(passportAddress.legacy ? [{ label: t("Existing address", "العنوان السابق"), value: passportAddress.legacy }] : []),
      ...addressFields.map((field) => ({ label: t(field.en, field.ar), value: display(passportAddress[field.key]) })),
      { label: t("PIN / Postal / Zip Code", "الرمز البريدي"), value: display(employee.passportZipCode) },
    ] },
    { title: t("Bank and contract", "البنك والعقد"), rows: [
      { label: t("Bank", "البنك"), value: name(employee.bank) },
      { label: t("Saudi IBAN", "الآيبان السعودي"), value: display(employee.bankIban) },
      { label: t("Payment method", "طريقة الدفع"), value: employee.paymentMethod === "WPS_BANK" ? t("WPS bank", "البنك - حماية الأجور") : employee.paymentMethod === "CASH" ? t("Cash", "نقدًا") : employee.paymentMethod === "BANK_TRANSFER" ? t("Bank transfer", "تحويل بنكي") : employee.paymentMethod },
      { label: t("Contract type", "نوع العقد"), value: employee.contractType === "FIXED_TERM" ? t("Fixed term", "محدد المدة") : employee.contractType === "INDEFINITE" ? t("Indefinite", "غير محدد المدة") : employee.contractType === "PART_TIME" ? t("Part time", "دوام جزئي") : employee.contractType === "TEMPORARY" ? t("Temporary", "مؤقت") : employee.contractType },
    ] },
    ...((employee.isExternal || employee.careOfDetails || employee.careOfPhone) ? [{
      title: t("External staff and care of", "الموظفون الخارجيون والرعاية"), rows: [
        { label: t("External staff", "موظف خارجي"), value: employee.isExternal ? t("Yes", "نعم") : t("No", "لا") },
        ...(employee.isExternal ? [{ label: t("Employer name", "اسم صاحب العمل"), value: display(employee.extEmployerName) },
          { label: t("Employer phone", "هاتف صاحب العمل"), value: display(employee.extEmployerPhone) }] : []),
        { label: t("Care of details", "تفاصيل الرعاية"), value: display(employee.careOfDetails) },
        { label: t("Care of phone", "هاتف الرعاية"), value: display(employee.careOfPhone) },
      ],
    }] : []),
  ] : [];
  const documents: Document[] = employee ? [
    { label: t("Saudi ID / Iqama", "الهوية / الإقامة"), url: employee.saudiIdImgUrl, expiry: employee.saudiIdExp },
    { label: t("Baladiya health card", "البطاقة الصحية"), url: employee.baladiyaImgUrl, expiry: employee.baladiyaExp },
    { label: t("Passport bio page", "صفحة بيانات الجواز"), url: employee.passportImgUrl, expiry: employee.passportExp },
  ] : [];
  const formatMoney = (value: string | number) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed.toFixed(2) : String(value);
  };
  const salaryRows: Row[] = salary ? [
    ...salaryFields.map((field) => ({ label: t(field.en, field.ar), value: `${formatMoney(salary[field.key])} ${t("SAR", "ر.س")}` })),
    { label: t("Gross salary", "إجمالي الراتب"), value: `${formatMoney(salary.grossSalary)} ${t("SAR", "ر.س")}` },
    { label: t("GOSI applicable", "خاضع للتأمينات"), value: salary.gosiApplicable ? t("Yes", "نعم") : t("No", "لا") },
  ] : [];
  const docRows = documents.map((doc) => ({ label: `${doc.label} — ${t("Expiry", "الانتهاء")}`, value: date(doc.expiry) }));
  async function excel() {
    if (!employee) return;
    try {
      setError("");
      const rows = [...sections.flatMap((section) => section.rows), ...docRows, ...salaryRows];
      await exportToXlsx({ fileName: `employee-${employee.empCode}`, sheetName: "Employee",
        columns: [{ key: "label", header: t("Field", "البيان"), width: 35 }, { key: "value", header: t("Value", "القيمة"), width: 50 }], rows });
    } catch (cause) { console.error("Could not export employee:", cause); setError("SERVER_ERROR"); }
  }
  function print() {
    try { setError(""); exportToPdf(); }
    catch (cause) { console.error("Could not print employee:", cause); setError("SERVER_ERROR"); }
  }
  async function copyAddress() {
    if (!employee) return;
    try { await navigator.clipboard.writeText(formatPassportAddress(passportAddress, employee.passportZipCode)); setCopyStatus("copied"); }
    catch (cause) { console.error("Could not copy passport address:", cause); setCopyStatus("error"); }
  }
  const renderRows = (rows: Row[]) => <dl className="grid gap-3 sm:grid-cols-2">{rows.map((row) => <div key={row.label}>
    <dt className="text-sm">{row.label}</dt><dd className="whitespace-pre-wrap break-words font-medium">{row.direction ? <bdi dir={row.direction}>{row.value}</bdi> : row.value}</dd>
  </div>)}</dl>;
  return <section>
    {admin && profilePrint && <EmployeeProfilePrint id={id} onClose={() => setProfilePrint(false)} />}
    {action && employee && <EmployeeActionDialog id={id} action={action} initial={salary ?? undefined} initialDetails={employee}
      onClose={() => setAction(null)} onDone={() => {
        setAction(null); setLoading(true); setError("");
        load().then(setEmployee).catch((cause: unknown) => { console.error("Could not reload employee:", cause); setError("SERVER_ERROR"); })
          .finally(() => setLoading(false));
      }} />}
    {zoom && <Lightbox document={zoom} onClose={() => setZoom(null)} />}
    {transfer && employee && <TransferDialog employeeId={id} currentStatus={employee.employmentStatus} onClose={() => setTransfer(false)}
      onDone={() => { setTransfer(false); if (admin) window.location.reload(); else router.push("/transfers"); }} />}
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">{t("Employee dossier", "ملف الموظف")}</h1>
      <div className="flex flex-wrap gap-2">
        <Link className={buttonClass} href={finance ? "/employees" : "/"}>{t("Back", "العودة")}</Link>
        {admin && employee?.employmentStatus === "ACTIVE" && !loading && <Link className={`${buttonClass} print:hidden`} href={`/settings/lookups?section=users&employeeId=${encodeURIComponent(employee.id)}`}>{t("Set as Shop User", "تعيين كمستخدم للمحل")}</Link>}
        {admin && <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy print:hidden`} disabled={!employee || loading} onClick={() => setProfilePrint(true)}>{t("Print Profile (A4)", "طباعة ملف الموظف")}</button>}
        {(admin || !finance) && <button type="button" className={buttonClass} disabled={!employee || loading} onClick={() => setTransfer(true)}>{t("Transfer / Change status", "نقل / تغيير الحالة")}</button>}
        <button type="button" className={buttonClass} disabled={!employee || loading} onClick={print}>{t("Print A4 / PDF", "طباعة A4 / PDF")}</button>
        <button type="button" className={buttonClass} disabled={!employee || loading} onClick={() => void excel()}>{t("Export Excel", "تصدير Excel")}</button>
      </div>
    </div>
    {salary && <label className="mb-4 flex items-center gap-2"><input type="checkbox" checked={includeSalary} onChange={(e) => setIncludeSalary(e.target.checked)} />
      {t("Include salary on print", "تضمين الراتب في الطباعة")}</label>}
    {error && <p role="alert" className="mb-4 text-status-danger">{employeeMessage(error, ar)}</p>}
    {loading && <p>{t("Loading...", "جارٍ التحميل...")}</p>}
    {employee && !loading && <>
      <article className="mb-4 rounded-xl border border-border bg-surface p-5">
        <div className="flex flex-wrap items-start gap-4">
          {employee.photoUrl ? <Image src={employee.photoUrl} width={105} height={135} unoptimized alt={t("Employee photo", "صورة الموظف")} className="aspect-[35/45] w-28 rounded border border-border object-cover" />
            : <div className="flex aspect-[35/45] w-28 items-center justify-center rounded border border-border text-center text-sm text-muted">{t("No photo", "لا توجد صورة")}</div>}
          <div><h2 className="text-xl font-bold">{employee.empCode} — {employee.nameEn} / {employee.nameAr}</h2>
            <p className="mt-2">{employee.shop.shopCode} — {name(employee.shop)} · {ar ? employee.shop.company.nameAr : employee.shop.company.nameEn}</p>
            <div className="mt-3 flex flex-wrap gap-2"><span className="rounded border border-brand-gold px-2 py-1">{employeeStatus(employee.approvalStatus, ar)}</span>
              <span className="rounded border border-border px-2 py-1">{employeeStatus(employee.employmentStatus, ar)}</span></div>
            {admin && employee.approvalStatus === "PENDING_ADMIN_APPROVAL" && <div className="mt-3 flex gap-2">
              <button type="button" className={buttonClass} onClick={() => setAction("approve")}>{t("Approve", "موافقة")}</button>
              <button type="button" className={buttonClass} onClick={() => setAction("reject")}>{t("Reject", "رفض")}</button></div>}
          </div>
        </div>
        {employee.approvalStatus === "REJECTED" && <p className="mt-4 rounded border border-status-danger p-3 text-status-danger">{t("Rejection reason", "سبب الرفض")}: {display(employee.rejectionReason)}</p>}
      </article>
      {sections.map((section) => <article key={section.title} className="mb-4 rounded-xl border border-border bg-surface p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">{section.title}</h2>
          {section.title === t("Home Address", "العنوان المنزلي") && <button type="button" className={buttonClass} onClick={() => void copyAddress()}>{t("Copy Full Address", "نسخ العنوان الكامل")}</button>}
        </div>
        {section.title === t("Home Address", "العنوان المنزلي") && copyStatus && <p role={copyStatus === "error" ? "alert" : "status"} className="mb-2 text-sm">{copyStatus === "copied" ? t("Address copied.", "تم نسخ العنوان.") : t("Could not copy address.", "تعذر نسخ العنوان.")}</p>}
        {renderRows(section.rows)}</article>)}
      <article className="mb-4 rounded-xl border border-border bg-surface p-5"><h2 className="mb-3 text-lg font-bold">{t("Documents", "الوثائق")}</h2>
        <div className="grid gap-4 sm:grid-cols-3">{documents.map((doc) => <div key={doc.label}>
          <h3 className="font-semibold">{doc.label}</h3><p className="mb-2 text-sm text-muted">{t("Expiry", "الانتهاء")}: {date(doc.expiry)}</p>
          {doc.url ? <button type="button" onClick={() => setZoom(doc)} aria-label={`${t("Zoom", "تكبير")} ${doc.label}`}>
            <Image src={doc.url} width={300} height={190} unoptimized alt={doc.label} className="h-36 w-full rounded border border-border object-contain" /></button>
            : <p className="rounded border border-border p-4 text-muted">{t("Not uploaded", "لم يتم الرفع")}</p>}
        </div>)}</div>
      </article>
      {salary && <article className="mb-4 rounded-xl border border-brand-gold bg-surface p-5"><div className="mb-3 flex justify-between gap-2">
        <h2 className="text-lg font-bold">{t("Salary breakdown", "تفاصيل الراتب")}</h2>
        {employee.approvalStatus === "APPROVED" && <button type="button" className={buttonClass} onClick={() => setAction("salary")}>{t("Edit salary", "تعديل الراتب")}</button>}
      </div>{renderRows(salaryRows)}</article>}
      {history && <article className="mb-4 rounded-xl border border-border bg-surface p-5"><h2 className="mb-3 text-lg font-bold">{t("Transfer & status history", "سجل النقل والحالة")}</h2><TransferTable rows={history} /></article>}
      <div className="print-only"><PrintLayout company={employee.shop.company} title={t("Employee full dossier", "ملف الموظف الكامل")} reference={employee.empCode}
        subtitle={`${employee.shop.shopCode} — ${name(employee.shop)}`}>
        <div className="print-identity"><div><strong>{employee.empCode} — {employee.nameEn} / {employee.nameAr}</strong>
          <p>{employee.shop.shopCode} — {name(employee.shop)}</p><p>{employeeStatus(employee.approvalStatus, ar)} · {employeeStatus(employee.employmentStatus, ar)}</p></div>
          {employee.photoUrl && <Image src={employee.photoUrl} width={96} height={112} unoptimized alt={t("Employee photo", "صورة الموظف")} />}</div>
        {sections.map((section) => <PrintInfoCard key={section.title} title={section.title}>{renderRows(section.rows)}</PrintInfoCard>)}
        <section data-print-section={t("Documents", "الوثائق")}><h2 className="mb-2 border-b border-brand-gold font-bold">{t("Documents", "الوثائق")}</h2>
          <div className="print-attachments">{documents.map((doc) => <div key={doc.label}>
            <p className="font-bold">{doc.label}</p><p>{t("Expiry", "الانتهاء")}: {date(doc.expiry)}</p>
            {doc.url ? <Image src={doc.url} width={300} height={190} unoptimized alt={doc.label} className="max-h-32 w-auto object-contain" /> : <p>{t("Not uploaded", "لم يتم الرفع")}</p>}
          </div>)}</div>
        </section>
        {includeSalary && salary && <PrintInfoCard title={t("Salary breakdown", "تفاصيل الراتب")}>{renderRows(salaryRows)}</PrintInfoCard>}
        {history && history.length > 0 && <section data-print-section={t("Transfer & status history", "سجل النقل والحالة")} className="mt-4"><h2 className="mb-2 border-b border-brand-gold font-bold">{t("Transfer & status history", "سجل النقل والحالة")}</h2><TransferTable rows={history} /></section>}
      </PrintLayout></div>
    </>}
  </section>;
}
