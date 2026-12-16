"use client";

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { useLanguage, useSessionUser } from "@/components/app-shell";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { payrollAmountInWords } from "@/lib/payroll-amount-words";

type Company = { id: string; companySlot: number; nameEn: string; nameAr: string };
type Employee = { id: string; empCode: string; nameEn: string; nameAr: string; gosiApplicable: boolean; basicAndHousing: string;
  shop: { id: string; companyId: string; nameEn: string; nameAr: string } };
type Entry = { employeeId: string; overtimeHours: string; actualHourlyWage: string; basicHourlyWage: string; dailyWage: string;
  gosiContributionBase: string; gosiRatePercent: string; advanceDeduction: string; statutoryDeductionArt91: string; otherDeductions: string };
type PreviewRow = { employee: { id: string; empCode: string; nameEn: string; nameAr: string }; grossSalary: string; totalDeductions: string; netSalary: string;
  basicSalary: string; housingAllowance: string; transportAllowance: string; otherAllowances: string; overtimePay: string;
  gosiDeduction: string; unpaidLeaveDeduction: string; advanceDeduction: string; statutoryDeductionArt91: string; otherDeductions: string;
  outstandingAdvance: string };
type Preview = { previewFingerprint: string; rows: PreviewRow[] };
type Run = { id: string; companyId: string; payMonth: string; payDate: string; status: string; company: { nameEn: string; nameAr: string }; _count: { salarySlips: number } };
type Slip = { id: string; slipNo: string; grossSalary: string; totalDeductions: string; netSalary: string;
  basicSalary: string; housingAllowance: string; transportAllowance: string; otherAllowances: string; overtimePay: string;
  gosiDeduction: string; unpaidLeaveDeduction: string; advanceDeduction: string; statutoryDeductionArt91: string; otherDeductions: string;
  remainingAdvanceSnapshot: string; paymentMethod: string;
  amountInWordsEn: string | null; amountInWordsAr: string | null;
  employee: { empCode: string; nameEn: string; nameAr: string } };
type Detail = { id: string; companyId: string; payMonth: string; payDate: string; status: string; company: { nameEn: string; nameAr: string; vatTrn: string; crNumber: string; logoUrl: string | null }; salarySlips: Slip[] };
type Options = { companies: Company[]; employees: Employee[] };
type WpsData = { payMonth: string; payDate: string; company: { nameEn: string; nameAr: string }; salarySlips: {
  basicSalary: string; housingAllowance: string; transportAllowance: string; otherAllowances: string; overtimePay: string;
  totalDeductions: string; netSalary: string; employee: { empCode: string; nameEn: string; nameAr: string;
    nationalIdNo: string; bankIban: string; bank: { nameEn: string; nameAr: string; wpsBankCode: string } };
}[] };

function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function initialEntry(employee: Employee): Entry {
  return { employeeId: employee.id, overtimeHours: "0", actualHourlyWage: "0", basicHourlyWage: "0", dailyWage: "0",
    gosiContributionBase: employee.gosiApplicable ? "" : "0", gosiRatePercent: employee.gosiApplicable ? "" : "0",
    advanceDeduction: "0", statutoryDeductionArt91: "0", otherDeductions: "0" };
}

async function responseData<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const data = await response.json() as { error?: string };
    throw new Error(data.error ?? "SERVER_ERROR");
  }
  return response.json() as Promise<T>;
}

export function PayrollPage() {
  const { language } = useLanguage();
  const isAdmin = useSessionUser()?.role === "FULL_ACCESS_ADMIN";
  const ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [options, setOptions] = useState<Options | null>(null), [runs, setRuns] = useState<Run[]>([]);
  const [revision, setRevision] = useState(0), [companyId, setCompanyId] = useState(""), [month, setMonth] = useState(() => today().slice(0, 7));
  const [payDate, setPayDate] = useState(today), [entries, setEntries] = useState<Record<string, Entry>>({});
  const [confirm, setConfirm] = useState(false), [rate, setRate] = useState(""), [preview, setPreview] = useState<Preview | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [printSelection, setPrintSelection] = useState<string>("list");
  const [pdfRendering, setPdfRendering] = useState(false), [pdfProgress, setPdfProgress] = useState("");
  const [bankIssues, setBankIssues] = useState<string[]>([]);
  const [wpsFormat,setWpsFormat]=useState("MUDAD_STANDARD");
  const [gosiData,setGosiData]=useState<{rows:{employee:{empCode:string;nameEn:string;nameAr:string};wageBase:string;employeeShare:string;employerShare:string}[];totals:{wage:string;employee:string;employer:string}}|null>(null);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetch("/api/payroll/options", { cache: "no-store", signal: controller.signal }).then((response) => responseData<Options>(response)),
      fetch("/api/payroll", { cache: "no-store", signal: controller.signal }).then((response) => responseData<Run[]>(response)),
    ]).then(([nextOptions, nextRuns]) => { setOptions(nextOptions); setRuns(nextRuns); setError(""); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load payroll:", cause); setError("LOAD_FAILED"); } });
    return () => controller.abort();
  }, [revision]);

  const employees = options?.employees.filter((employee) => employee.shop.companyId === companyId) ?? [];
  const selected = Object.values(entries);
  const rows = [
    ["overtimeHours", t("Overtime hours", "ساعات العمل الإضافي")],
    ["actualHourlyWage", t("Actual hourly wage", "الأجر الفعلي للساعة")],
    ["basicHourlyWage", t("Basic hourly wage", "الأجر الأساسي للساعة")],
    ["dailyWage", t("Daily wage", "الأجر اليومي")],
    ["gosiContributionBase", t("Insurance contribution wage", "أجر الاشتراك التأميني")],
    ["gosiRatePercent", t("Employee contribution %", "نسبة اشتراك الموظف %")],
    ["advanceDeduction", t("Advance deduction", "خصم السلفة")],
    ["statutoryDeductionArt91", t("Damage deduction", "خصم الأضرار")],
    ["otherDeductions", t("Other deductions", "خصومات أخرى")],
  ] as const;
  const employeeName = (employee: { empCode: string; nameEn: string; nameAr: string }) =>
    `${employee.empCode} — ${ar ? employee.nameAr : employee.nameEn}`;
  const payload = () => ({ companyId, month, confirmCurrentData: confirm, entries: selected });
  const changeEntry = (id: string, key: keyof Omit<Entry, "employeeId">, value: string) => {
    setEntries((current) => ({ ...current, [id]: { ...current[id], [key]: value } }));
    setPreview(null);
  };
  const toggleEmployee = (employee: Employee, checked: boolean) => {
    setEntries((current) => {
      const next = { ...current };
      if (checked) next[employee.id] = initialEntry(employee); else delete next[employee.id];
      return next;
    });
    setPreview(null);
  };
  async function makePreview() {
    setBusy(true); setError(""); setPreview(null);
    try {
      const response = await fetch("/api/payroll/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload()) });
      setPreview(await responseData<Preview>(response));
    } catch (cause) { console.error("Could not preview payroll:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
    finally { setBusy(false); }
  }
  async function saveDraft() {
    if (!preview) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/payroll", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...payload(), payDate, previewFingerprint: preview.previewFingerprint }) });
      await responseData<{ id: string }>(response);
      setEntries({}); setPreview(null); setConfirm(false); setRevision((value) => value + 1);
    } catch (cause) { console.error("Could not save payroll draft:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
    finally { setBusy(false); }
  }
  async function loadDetail(id: string) {
    setBusy(true); setError("");
    try { setDetail(await responseData<Detail>(await fetch(`/api/payroll/${id}`, { cache: "no-store" }))); }
    catch (cause) { console.error("Could not load payroll draft:", cause); setError("LOAD_FAILED"); }
    finally { setBusy(false); }
  }
  async function deleteDraft(id: string) {
    if (!window.confirm(t("Delete this draft?", "حذف هذه المسودة؟"))) return;
    setBusy(true); setError("");
    try {
      await responseData<{ deleted: boolean }>(await fetch(`/api/payroll/${id}`, { method: "DELETE" }));
      setDetail(null); setRevision((value) => value + 1);
    } catch (cause) { console.error("Could not delete payroll draft:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
    finally { setBusy(false); }
  }
  async function approveDraft(id: string) {
    if (!window.confirm(t(
      "Approve this payroll and record its advance deductions on the stated payment date? Deductions are applied to the oldest advances first. Approval does not record salary payment.",
      "اعتماد مسير الرواتب وتسجيل خصومات السلف بتاريخ الدفع المحدد؟ تُخصم السلف الأقدم أولاً. لا يسجل الاعتماد دفع الرواتب.",
    ))) return;
    setBusy(true); setError("");
    try {
      await responseData<{ status: string }>(await fetch(`/api/payroll/${id}/approve`, { method: "POST",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmDeductions: true }) }));
      setDetail(null); setRevision((value) => value + 1);
    } catch (cause) { console.error("Could not approve payroll:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
    finally { setBusy(false); }
  }
  async function excel() {
    if (!detail) return;
    try {
      await exportToXlsx({ fileName: "payroll", sheetName: "Payroll", columns: [
        { key: "company", header: t("Company", "الشركة") }, { key: "employee", header: t("Employee", "الموظف") },
        { key: "gross", header: t("Gross (SAR)", "الإجمالي (ر.س)") }, { key: "deductions", header: t("Deductions (SAR)", "الخصومات (ر.س)") },
        { key: "net", header: t("Net (SAR)", "الصافي (ر.س)") },
      ], rows: detail.salarySlips.map((slip) => ({ company: ar ? detail.company.nameAr : detail.company.nameEn, employee: employeeName(slip.employee),
        gross: slip.grossSalary, deductions: slip.totalDeductions, net: slip.netSalary })) });
    } catch (cause) { console.error("Could not export payroll:", cause); setError("EXPORT_FAILED"); }
  }
  async function loadGosi(){
    if(!detail)return;
    const response=await fetch(`/api/payroll/gosi?companyId=${detail.companyId}&month=${detail.payMonth.slice(0,7)}`,{cache:"no-store"});
    if(response.ok)setGosiData(await response.json());
  }
  async function exportWps() {
    if (!detail || !window.confirm(t(
      "Use current employee bank details to prepare a review spreadsheet? Check the spreadsheet against your bank's required format before submission.",
      "إعداد كشف مراجعة باستخدام البيانات البنكية الحالية؟ راجع الكشف وفق متطلبات البنك قبل التقديم.",
    ))) return;
    setBusy(true); setError(""); setBankIssues([]);
    try {
      const response = await fetch(`/api/payroll/${detail.id}/wps`, { method: "POST",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmCurrentBankDetails: true }) });
      if (!response.ok) {
        const problem = await response.json() as { error?: string; employees?: { empCode: string; nameEn: string; nameAr: string }[] };
        if (problem.error === "INCOMPLETE_BANK_DETAILS") setBankIssues((problem.employees ?? []).map(employeeName));
        throw new Error(problem.error ?? "SERVER_ERROR");
      }
      const data = await response.json() as WpsData;
      if(wpsFormat==="MUDAD_STANDARD"){
        const csv=["establishmentId,bankCode,nationalId,iban,month,netPay"].concat(data.salarySlips.map((slip)=>[
          "",slip.employee.bank.wpsBankCode,slip.employee.nationalIdNo,slip.employee.bankIban,data.payMonth.slice(0,7),slip.netSalary
        ].join(","))).join("\n");
        const blob=new Blob(["\uFEFF"+csv],{type:"text/csv;charset=utf-8"});
        const url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=`wps-mudad-${data.payMonth.slice(0,7)}.csv`;document.body.append(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
        return;
      }
      await exportToXlsx({ fileName: `wps-review-${data.payMonth.slice(0, 7)}`, sheetName: "WPS review", columns: [
        { key: "company", header: t("Company", "الشركة") }, { key: "month", header: t("Month", "الشهر") },
        { key: "date", header: t("Payment date", "تاريخ الدفع") }, { key: "employee", header: t("Employee", "الموظف") },
        { key: "id", header: t("National ID / Iqama", "الهوية / الإقامة") }, { key: "bank", header: t("Bank", "البنك") },
        { key: "bankCode", header: t("Bank code", "رمز البنك") }, { key: "iban", header: "IBAN" },
        { key: "basic", header: t("Basic salary (SAR)", "الراتب الأساسي (ر.س)") },
        { key: "housing", header: t("Housing (SAR)", "السكن (ر.س)") },
        { key: "transport", header: t("Transport (SAR)", "النقل (ر.س)") },
        { key: "allowances", header: t("Other allowances (SAR)", "البدلات الأخرى (ر.س)") },
        { key: "overtime", header: t("Overtime (SAR)", "الإضافي (ر.س)") },
        { key: "deductions", header: t("Deductions (SAR)", "الخصومات (ر.س)") },
        { key: "net", header: t("Net (SAR)", "الصافي (ر.س)") },
      ], rows: data.salarySlips.map((slip) => ({
        company: ar ? data.company.nameAr : data.company.nameEn, month: data.payMonth.slice(0, 7), date: data.payDate.slice(0, 10),
        employee: employeeName(slip.employee), id: slip.employee.nationalIdNo,
        bank: ar ? slip.employee.bank.nameAr : slip.employee.bank.nameEn, bankCode: slip.employee.bank.wpsBankCode,
        iban: slip.employee.bankIban, basic: slip.basicSalary, housing: slip.housingAllowance, transport: slip.transportAllowance,
        allowances: slip.otherAllowances, overtime: slip.overtimePay, deductions: slip.totalDeductions, net: slip.netSalary,
      })) });
    } catch (cause) { console.error("Could not export bank review:", cause); setError(cause instanceof Error ? cause.message : "EXPORT_FAILED"); }
    finally { setBusy(false); }
  }
  function print(selection: string) {
    try {
      flushSync(() => setPrintSelection(selection));
      exportToPdf();
    } catch (cause) { console.error("Could not print payroll:", cause); setError("EXPORT_FAILED"); }
  }
  async function exportSlips(format: "merged" | "zip") {
    if (!detail || detail.salarySlips.length === 0) return;
    setBusy(true); setError("");
    try {
      const [{ jsPDF }, { capturePayrollSlip, addPayrollPdfPages, downloadPayrollBlob }] = await Promise.all([
        import("jspdf"), import("@/lib/payroll-pdf"),
      ]);
      const zip = format === "zip" ? new (await import("jszip")).default() : null;
      const merged = format === "merged" ? new jsPDF({ format: "a4", unit: "mm", orientation: "portrait" }) : null;
      for (let index = 0; index < detail.salarySlips.length; index += 1) {
        const slip = detail.salarySlips[index];
        flushSync(() => { setPdfRendering(true); setPrintSelection(slip.id); setPdfProgress(`${index + 1} / ${detail.salarySlips.length}`); });
        const element = document.querySelector<HTMLElement>("[data-payroll-pdf-capture] [data-print-layout]");
        if (!element) throw new Error("Salary slip is unavailable");
        const capture = await capturePayrollSlip(element, language);
        const pdf = merged ?? new jsPDF({ format: "a4", unit: "mm", orientation: "portrait" });
        addPayrollPdfPages(pdf, capture, merged ? index === 0 : true);
        if (zip) zip.file(`${slip.employee.empCode.replace(/[^A-Za-z0-9_-]/g, "_")}-${slip.id}.pdf`, pdf.output("blob"));
      }
      if (zip) downloadPayrollBlob(await zip.generateAsync({ type: "blob" }), `salary-slips-${detail.payMonth.slice(0, 7)}.zip`);
      if (merged) downloadPayrollBlob(merged.output("blob"), `salary-slips-${detail.payMonth.slice(0, 7)}.pdf`);
    } catch (cause) { console.error("Could not export salary slips:", cause); setError("EXPORT_FAILED"); }
    finally { setPdfRendering(false); setPdfProgress(""); setBusy(false); }
  }
  const errorMessage = error === "PREVIEW_CHANGED" || error === "PAYROLL_CHANGED" || error === "ADVANCE_ALLOCATION_CHANGED" ? t("The payroll details changed. Prepare and review a new draft.", "تغيرت بيانات الرواتب. أعد إعداد المسودة وراجعها.")
    : error === "DUPLICATE_PAYROLL" || error === "DUPLICATE_EMPLOYEE_PAYROLL" ? t("Payroll already exists for an employee in this month.", "توجد رواتب مسجلة لأحد الموظفين في هذا الشهر.")
    : error === "FUTURE_DEDUCTION" ? t("Advance deductions cannot be recorded before the payment date.", "لا يمكن تسجيل خصم السلف قبل تاريخ الدفع.")
    : error === "DUPLICATE_DEDUCTION" || error === "UNRECONCILED_LEDGER" || error === "INVALID_ORDER" || error === "INVALID_LEDGER" ?
      t("Review the advance ledger before approving this payroll.", "راجع سجل السلف قبل اعتماد مسير الرواتب.")
    : error === "INCOMPLETE_BANK_DETAILS" ? t("Complete the identity, bank, bank code and valid Saudi IBAN for these employees:", "أكمل الهوية والبنك ورمز البنك ورقم الآيبان السعودي الصحيح للموظفين التاليين:")
    : error === "NO_BANK_EMPLOYEES" ? t("This payroll has no bank-paid employees.", "لا يوجد موظفون يتقاضون رواتبهم عبر البنك في هذا المسير.")
    : error === "DAMAGE_DEDUCTION_LIMIT" || error === "ADVANCE_DEDUCTION_LIMIT" || error === "TOTAL_DEDUCTION_LIMIT" ? t("A deduction exceeds the permitted limit.", "يتجاوز أحد الخصومات الحد المسموح.")
    : t("Could not complete the request. Check the details and try again.", "تعذر إكمال العملية. تحقق من البيانات وحاول مجددًا.");

  return <section className="space-y-5">
    <h1 className="text-2xl font-bold">{t("Payroll", "الرواتب")}</h1>
    <p className="text-sm text-muted">{t("Drafts do not deduct advances. Approval does not record salary payment.", "المسودات لا تخصم السلف. لا يسجل الاعتماد دفع الرواتب.")}</p>
    {error && <div role="alert" className="text-status-danger"><p>{errorMessage}</p>{error === "INCOMPLETE_BANK_DETAILS" && <ul>{bankIssues.map((name) => <li key={name}>{name}</li>)}</ul>}</div>}
    <div className="rounded-xl border border-border bg-surface p-4">
      <h2 className="text-lg font-bold">{t("Prepare draft", "إعداد مسودة")}</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label>{t("Company", "الشركة")}<select className={inputClass} value={companyId} onChange={(event) => {
          setCompanyId(event.target.value); setEntries({}); setPreview(null); setConfirm(false);
        }}><option value="">{t("Select", "اختر")}</option>{options?.companies.map((company) =>
          <option value={company.id} key={company.id}>{ar ? company.nameAr : company.nameEn}</option>)}</select></label>
        <label>{t("Payroll month", "شهر الرواتب")}<input type="month" className={inputClass} value={month} onChange={(event) => { setMonth(event.target.value); setPreview(null); }} /></label>
        <label>{t("Payment date", "تاريخ الدفع")}<input type="date" className={inputClass} value={payDate} onChange={(event) => setPayDate(event.target.value)} /></label>
      </div>
      {companyId && <div className="mt-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={buttonClass} onClick={() => { setEntries(Object.fromEntries(employees.map((employee) => [employee.id, initialEntry(employee)]))); setPreview(null); }}>{t("Select all", "تحديد الكل")}</button>
          <button type="button" className={buttonClass} onClick={() => { setEntries({}); setPreview(null); }}>{t("Clear", "مسح")}</button>
          <span className="text-sm text-muted">{selected.length} {t("selected", "تم تحديده")}</span>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label>{t("Employee contribution %", "نسبة اشتراك الموظف %")}<input inputMode="decimal" className={inputClass} value={rate} onChange={(event) => setRate(event.target.value)} /></label>
          <button type="button" className={buttonClass} disabled={!rate || !selected.length} onClick={() => {
            setEntries((current) => Object.fromEntries(Object.entries(current).map(([id, entry]) => {
              const employee = employees.find((item) => item.id === id);
              return [id, employee?.gosiApplicable ? { ...entry, gosiRatePercent: rate, gosiContributionBase: employee.basicAndHousing } : entry];
            }))); setPreview(null);
          }}>{t("Apply rate and basic + housing basis", "تطبيق النسبة وأساس الأساسي والسكن")}</button>
        </div>
        <div className="max-h-[36rem] space-y-2 overflow-y-auto">
          {employees.length === 0 && <p className="text-muted">{t("No eligible employees.", "لا يوجد موظفون مؤهلون.")}</p>}
          {employees.map((employee) => <div key={employee.id} className="rounded-lg border border-border p-3">
            <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(entries[employee.id])}
              onChange={(event) => toggleEmployee(employee, event.target.checked)} />
              <span>{employeeName(employee)} · {ar ? employee.shop.nameAr : employee.shop.nameEn}</span></label>
            {entries[employee.id] && <details className="mt-2"><summary className="cursor-pointer text-sm text-muted">{t("Payroll details", "تفاصيل الراتب")}</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{rows.map(([key, label]) => <label key={key} className="text-sm">{label}
                <input className={inputClass} inputMode="decimal" value={entries[employee.id][key]}
                  onChange={(event) => changeEntry(employee.id, key, event.target.value)} /></label>)}</div></details>}
          </div>)}
        </div>
        <label className="flex items-start gap-2"><input type="checkbox" checked={confirm} onChange={(event) => { setConfirm(event.target.checked); setPreview(null); }} />
          <span>{t("I have reviewed the current salary, insurance and advance details.", "راجعت بيانات الراتب والتأمين والسلف الحالية.")}</span></label>
        <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} disabled={busy || !selected.length || !confirm} onClick={() => void makePreview()}>{t("Preview", "معاينة")}</button>
          <button type="button" className={buttonClass} disabled={busy || !preview || !payDate} onClick={() => void saveDraft()}>{t("Save draft", "حفظ المسودة")}</button></div>
      </div>}
      {preview && <div className="mt-4 overflow-x-auto"><table className="w-full text-start text-sm"><thead><tr>
        {[t("Employee", "الموظف"), t("Gross", "الإجمالي"), t("Deductions", "الخصومات"), t("Net", "الصافي")].map((label) => <th key={label} className="border-b border-border p-2 text-start">{label}</th>)}
      </tr></thead><tbody>{preview.rows.map((row) => <tr key={row.employee.id}><td className="border-b border-border p-2">
        {employeeName(row.employee)}<details className="mt-1 text-xs"><summary className="cursor-pointer text-muted">{t("View breakdown", "عرض التفاصيل")}</summary>
          <dl className="mt-1 space-y-1">{([
            [t("Basic salary", "الراتب الأساسي"), row.basicSalary], [t("Housing allowance", "بدل السكن"), row.housingAllowance],
            [t("Transport allowance", "بدل النقل"), row.transportAllowance], [t("Other allowances", "بدلات أخرى"), row.otherAllowances],
            [t("Overtime", "العمل الإضافي"), row.overtimePay], [t("Insurance deduction", "خصم التأمينات"), row.gosiDeduction],
            [t("Unpaid leave", "الإجازة غير المدفوعة"), row.unpaidLeaveDeduction], [t("Advance deduction", "خصم السلفة"), row.advanceDeduction],
            [t("Damage deduction", "خصم الأضرار"), row.statutoryDeductionArt91], [t("Other deductions", "خصومات أخرى"), row.otherDeductions],
            [t("Current advance balance", "رصيد السلفة الحالي"), row.outstandingAdvance],
          ] as const).map(([label, amount]) => <div key={label} className="flex justify-between gap-4"><dt>{label}</dt><dd className="tabular-nums">{amount}</dd></div>)}</dl>
        </details></td>
        {[row.grossSalary, row.totalDeductions, row.netSalary].map((value, index) => <td key={index} className="border-b border-border p-2 text-end tabular-nums">{value}</td>)}</tr>)}</tbody></table></div>}
    </div>
    <div className="rounded-xl border border-border bg-surface p-4"><h2 className="text-lg font-bold">{t("Payroll runs", "مسيرات الرواتب")}</h2>
      {runs.length === 0 ? (
        <p className="mt-3 text-sm text-muted">{t("No payroll runs yet. Select a company above to prepare a draft.", "لا توجد مسيرات رواتب بعد. اختر شركة أعلاه لإعداد مسودة.")}</p>
      ) : (
        <div className="mt-3 space-y-2">{runs.map((run) => <div key={run.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
          <span>{ar ? run.company.nameAr : run.company.nameEn} · {run.payMonth.slice(0, 7)} · {t("Payment date", "تاريخ الدفع")}: {run.payDate.slice(0, 10)} · {run._count.salarySlips} {t("employees", "موظف")} · {run.status === "DRAFT" ? t("Draft", "مسودة") : t("Approved", "معتمد")}</span>
          <div className="flex gap-2"><button type="button" className={buttonClass} disabled={busy} onClick={() => void loadDetail(run.id)}>{t("View", "عرض")}</button>
            {isAdmin && run.status === "DRAFT" && <button type="button" className={buttonClass} disabled={busy} onClick={() => void approveDraft(run.id)}>{t("Approve", "اعتماد")}</button>}
            {run.status === "DRAFT" && <button type="button" className={buttonClass} disabled={busy} onClick={() => void deleteDraft(run.id)}>{t("Delete", "حذف")}</button>}</div>
        </div>)}</div>
      )}
    </div>
    {detail && <div className="rounded-xl border border-border bg-surface p-4"><div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold">{detail.status === "DRAFT" ? t("Draft details", "تفاصيل المسودة") : t("Payroll details", "تفاصيل الرواتب")}</h2>
      <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} onClick={() => print("list")}>{t("Print list", "طباعة القائمة")}</button>
        <button type="button" className={buttonClass} onClick={() => print("all")}>{t("Print all slips", "طباعة جميع المسيرات")}</button>
        <button type="button" className={buttonClass} disabled={busy} onClick={() => void exportSlips("merged")}>{t("Download PDF", "تنزيل PDF")}</button>
        <button type="button" className={buttonClass} disabled={busy} onClick={() => void exportSlips("zip")}>{t("Download slips ZIP", "تنزيل المسيرات ZIP")}</button>
        {detail.status === "APPROVED" && <><select className={inputClass} aria-label={t("WPS format","صيغة حماية الأجور")} value={wpsFormat} onChange={(e)=>setWpsFormat(e.target.value)}><option value="MUDAD_STANDARD">Mudad Standard CSV</option><option value="AL_RAJHI">Al Rajhi</option><option value="SNB_ALAHLI">SNB / AlAhli</option><option value="RIYAD_BANK">Riyad Bank</option><option value="ALINMA">Alinma</option></select><button type="button" className={buttonClass} disabled={busy} onClick={() => void exportWps()}>{t("Bank / Mudad WPS Export","تصدير البنك / مدد")}</button><button type="button" className={buttonClass} onClick={()=>void loadGosi()}>{t("GOSI summary","ملخص التأمينات")}</button></>}
        <button type="button" className={buttonClass} onClick={() => void excel()}>{t("Export Excel", "تصدير Excel")}</button></div></div>
      {pdfProgress && <p role="status" className="mt-2 text-sm text-muted">{t("Preparing slips", "جارٍ إعداد المسيرات")} {pdfProgress}</p>}
      <p className="mt-2">{ar ? detail.company.nameAr : detail.company.nameEn} · {detail.payMonth.slice(0, 7)} · {t("Payment date", "تاريخ الدفع")}: {detail.payDate.slice(0, 10)}</p>
      <div className="mt-3 overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="p-2 text-start">{t("Employee", "الموظف")}</th>
        <th className="p-2 text-end">{t("Gross", "الإجمالي")}</th><th className="p-2 text-end">{t("Deductions", "الخصومات")}</th><th className="p-2 text-end">{t("Net", "الصافي")}</th>
        <th className="p-2 text-start">{t("Slip", "المسير")}</th></tr></thead>
        <tbody>{detail.salarySlips.map((slip) => <tr key={slip.id}><td className="border-t border-border p-2">{employeeName(slip.employee)}</td>
          {[slip.grossSalary, slip.totalDeductions, slip.netSalary].map((value, index) => <td key={index} className="border-t border-border p-2 text-end tabular-nums">{value}</td>)}
          <td className="border-t border-border p-2"><button type="button" className={buttonClass} onClick={() => print(slip.id)}>{t("Print slip", "طباعة المسير")}</button></td></tr>)}</tbody></table></div>
      {gosiData&&<div className="mt-4 overflow-x-auto rounded-xl border border-border p-3"><h3 className="mb-2 font-semibold">{t("GOSI Monthly Summary","ملخص التأمينات الشهري")}</h3><button type="button" className={buttonClass} onClick={() => print("gosi")}>{t("Print GOSI summary", "طباعة ملخص التأمينات")}</button><table className="w-full text-sm"><thead><tr><th className="p-2 text-start">{t("Employee","الموظف")}</th><th className="p-2 text-end">{t("Wage base","أجر الاشتراك")}</th><th className="p-2 text-end">{t("Employee share","اشتراك الموظف")}</th><th className="p-2 text-end">{t("Employer share","اشتراك صاحب العمل")}</th></tr></thead><tbody>{gosiData.rows.map((row)=><tr key={row.employee.empCode}><td className="border-t border-border p-2">{employeeName(row.employee)}</td><td className="border-t border-border p-2 text-end tabular-nums">{row.wageBase}</td><td className="border-t border-border p-2 text-end tabular-nums">{row.employeeShare}</td><td className="border-t border-border p-2 text-end tabular-nums">{row.employerShare}</td></tr>)}</tbody></table><p className="mt-2 tabular-nums">{t("Totals","الإجماليات")}: {gosiData.totals.wage} · {gosiData.totals.employee} · {gosiData.totals.employer}</p></div>}
    </div>}
    {detail && printSelection === "list" && <div className="hidden print:block"><PrintLayout company={detail.company} title={detail.status === "DRAFT" ? t("Draft payroll", "مسودة الرواتب") : t("Payroll", "مسير الرواتب")} subtitle={detail.payMonth.slice(0, 7)}>
      <table className="w-full text-sm"><thead><tr><th className="text-start">{t("Employee", "الموظف")}</th>
        <th data-print-numeric="">{t("Gross", "الإجمالي")}</th><th data-print-numeric="">{t("Deductions", "الخصومات")}</th><th data-print-numeric="">{t("Net", "الصافي")}</th></tr></thead>
        <tbody>{detail.salarySlips.map((slip) => <tr key={slip.id}><td>{employeeName(slip.employee)}</td>
          {[slip.grossSalary, slip.totalDeductions, slip.netSalary].map((value, index) => <td key={index} data-print-numeric="">{value}</td>)}</tr>)}</tbody></table>
    </PrintLayout></div>}
    {detail && gosiData && printSelection === "gosi" && <div className="hidden print:block"><PrintLayout company={detail.company} title={t("GOSI Monthly Summary", "ملخص التأمينات الشهري")} subtitle={detail.payMonth.slice(0, 7)}>
      <table><thead><tr>{[t("Employee", "الموظف"), t("Wage base", "أجر الاشتراك"), t("Employee share", "اشتراك الموظف"), t("Employer share", "اشتراك صاحب العمل")].map((heading) => <th key={heading}>{heading}</th>)}</tr></thead>
        <tbody>{gosiData.rows.map((row) => <tr key={row.employee.empCode}><td>{employeeName(row.employee)}</td><td data-print-numeric>{row.wageBase}</td><td data-print-numeric>{row.employeeShare}</td><td data-print-numeric>{row.employerShare}</td></tr>)}</tbody>
        <tfoot><tr><td>{t("Totals", "الإجماليات")}</td><td data-print-numeric>{gosiData.totals.wage}</td><td data-print-numeric>{gosiData.totals.employee}</td><td data-print-numeric>{gosiData.totals.employer}</td></tr></tfoot></table>
    </PrintLayout></div>}
    {detail && printSelection !== "list" && printSelection !== "gosi" && <div data-payroll-pdf-capture={pdfRendering ? "" : undefined}
      aria-hidden={pdfRendering || undefined} className={pdfRendering ? "pointer-events-none fixed left-0 top-0 -z-10" : "hidden print:block"}>{detail.salarySlips
      .filter((slip) => printSelection === "all" || slip.id === printSelection).map((slip, index) => {
        const words = payrollAmountInWords(slip.netSalary);
        const values = [
          [t("Basic salary", "الراتب الأساسي"), slip.basicSalary],
          [t("Housing allowance", "بدل السكن"), slip.housingAllowance],
          [t("Transport allowance", "بدل النقل"), slip.transportAllowance],
          [t("Other allowances", "بدلات أخرى"), slip.otherAllowances],
          [t("Overtime", "العمل الإضافي"), slip.overtimePay],
          [t("Gross salary", "إجمالي الراتب"), slip.grossSalary],
          [t("Insurance deduction", "خصم التأمينات"), slip.gosiDeduction],
          [t("Unpaid leave", "الإجازة غير المدفوعة"), slip.unpaidLeaveDeduction],
          [t("Advance deduction", "خصم السلفة"), slip.advanceDeduction],
          [t("Damage deduction", "خصم الأضرار"), slip.statutoryDeductionArt91],
          [t("Other deductions", "خصومات أخرى"), slip.otherDeductions],
          [t("Total deductions", "إجمالي الخصومات"), slip.totalDeductions],
          [t("Net salary", "صافي الراتب"), slip.netSalary],
          [t("Remaining advance", "المتبقي من السلفة"), slip.remainingAdvanceSnapshot],
        ];
        const formatMoney = (value: string) => {
          const parsed = Number(value);
          return Number.isFinite(parsed) ? parsed.toFixed(2) : value;
        };
        return <div key={slip.id} style={index ? { breakBefore: "page" } : undefined}>
          <PrintLayout company={detail.company} title={detail.status === "DRAFT" ? t("Draft salary slip", "مسودة مسير الراتب") : t("Salary slip", "مسير الراتب")} subtitle={detail.payMonth.slice(0, 7)} reference={slip.slipNo}
            signatureLabels={[t("Prepared by", "أعده"), t("Employee signature", "توقيع الموظف"), t("Approved by", "اعتمده")]}>
            <p className="mb-3 font-bold">{slip.employee.empCode} — {slip.employee.nameEn} / {slip.employee.nameAr}</p>
            <p className="mb-2 text-sm">{t("Payment date", "تاريخ الدفع")}: <span dir="ltr" className="inline-block">{detail.payDate.slice(0, 10)}</span> · {t("Payment method", "طريقة الدفع")}: {slip.paymentMethod === "WPS_BANK" ? t("WPS bank", "البنك - حماية الأجور") : slip.paymentMethod === "CASH" ? t("Cash", "نقدًا") : slip.paymentMethod}</p>
            <table><thead><tr><th>{t("Details", "التفاصيل")}</th><th data-print-numeric="">{t("Amount", "المبلغ")}</th></tr></thead>
              <tbody>{values.map(([label, amount]) => <tr key={label}><td className="border-b border-slate-200 py-1">{label}</td>
              <td className="border-b border-slate-200 py-1" data-print-numeric=""><span dir="ltr">{formatMoney(amount)}</span> {t("SAR", "ر.س")}</td></tr>)}</tbody></table>
            <div className="mt-4 text-sm"><p dir="ltr">{slip.amountInWordsEn ?? words.en}</p><p dir="rtl">{slip.amountInWordsAr ?? words.ar}</p></div>
            <div className="mt-4 h-20 w-28 border border-slate-400 p-2 text-xs">{t("Fingerprint", "بصمة الموظف")}</div>
            <p className="mt-2 text-xs">{detail.status === "DRAFT" ? t("Draft — not proof of payment", "مسودة — لا تثبت الدفع") : t("Not proof of payment", "لا يثبت الدفع")}</p>
          </PrintLayout>
        </div>;
      })}</div>}
  </section>;
}
