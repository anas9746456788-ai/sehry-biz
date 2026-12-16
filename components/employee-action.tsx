"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass, responseError } from "@/components/company-shared";
import { employeeMessage } from "@/components/employee-shared";
import type { Employee, SalaryValues } from "@/components/employee-shared";

export type EmployeeAction = "approve" | "reject" | "salary";
const fields = [
  { key: "basicSalary", en: "Basic salary", ar: "الراتب الأساسي" },
  { key: "housingAllowance", en: "Housing allowance", ar: "بدل السكن" },
  { key: "transportAllowance", en: "Transport allowance", ar: "بدل النقل" },
  { key: "otherAllowances", en: "Other allowances", ar: "البدلات الأخرى" },
] as const;
export const salaryFields = fields;
const empty: SalaryValues = { basicSalary: "0", housingAllowance: "0", transportAllowance: "0", otherAllowances: "0", gosiApplicable: true };

export function EmployeeActionDialog({ id, action, initial, initialDetails, onClose, onDone }: {
  id: string; action: EmployeeAction; initial?: SalaryValues;
  initialDetails?: Pick<Employee, "joiningDate" | "bankIban" | "isSaudiNational" | "gosiExcluded">;
  onClose: () => void; onDone: () => void;
}) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [values, setValues] = useState<SalaryValues>(initial ? {
    basicSalary: initial.basicSalary, housingAllowance: initial.housingAllowance,
    transportAllowance: initial.transportAllowance, otherAllowances: initial.otherAllowances, gosiApplicable: initial.gosiApplicable,
  } : action === "approve" ? { ...empty, basicSalary: "" } : empty);
  const [reason, setReason] = useState("");
  const [joiningDate, setJoiningDate] = useState(initialDetails?.joiningDate?.slice(0, 10) ?? "");
  const [bankIban, setBankIban] = useState(initialDetails?.bankIban ?? "");
  const [isSaudiNational, setIsSaudiNational] = useState(initialDetails?.isSaudiNational ?? false);
  const [gosiExcluded, setGosiExcluded] = useState(initialDetails?.gosiExcluded ?? false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const cents = fields.map(({ key }) => {
    const value = values[key];
    if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(value)) return null;
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
  });
  const total = cents.some((value) => value === null) ? null : cents.reduce<bigint>((sum, value) => sum + (value ?? BigInt(0)), BigInt(0));
  const validBasicSalary = cents[0] !== null && cents[0] > BigInt(0);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action === "approve" && !validBasicSalary) { setError("SALARY_REQUIRED"); return; }
    if (action !== "reject" && total === null) { setError("INVALID_SALARY"); return; }
    if (action === "reject" && !reason.trim()) { setError("INVALID_REJECTION_REASON"); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/employees/${encodeURIComponent(id)}/${action}`, {
        method: action === "salary" ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "reject" ? { rejectionReason: reason } : action === "approve"
          ? { ...values, joiningDate, bankIban, isSaudiNational, gosiExcluded } : values),
      });
      if (!response.ok) throw new Error(await responseError(response));
      await response.json();
      window.dispatchEvent(new Event("shehry:approvals-changed"));
      onDone();
    } catch (cause) {
      console.error("Could not update employee approval or salary:", cause);
      setError(cause instanceof Error ? cause.message : "SERVER_ERROR");
    } finally { setBusy(false); }
  }
  return <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
    className="m-auto max-h-[90vh] w-[min(94vw,36rem)] overflow-auto rounded-xl border border-brand-gold bg-surface p-5 text-foreground backdrop:bg-black/60">
    <form onSubmit={submit} className="space-y-4">
      <h2 className="text-xl font-bold">{action === "approve" ? t("Approve & set salary", "الموافقة وتحديد الراتب")
        : action === "reject" ? t("Reject employee", "رفض الموظف") : t("Edit salary", "تعديل الراتب")}</h2>
      {error && <p role="alert" className="text-status-danger">{employeeMessage(error, ar)}</p>}
      {action === "reject" ? <label className="block">{t("Rejection reason", "سبب الرفض")}
        <textarea required maxLength={5000} className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label> : <>
        <div className="grid gap-3 sm:grid-cols-2">{fields.map((field) => <label key={field.key}>
          {t(field.en, field.ar)}{action === "approve" && field.key === "basicSalary" ? " *" : ""}<input required type="text" inputMode="decimal" dir="ltr" className={inputClass}
            aria-invalid={action === "approve" && field.key === "basicSalary" && !validBasicSalary}
            aria-describedby={action === "approve" && field.key === "basicSalary" && !validBasicSalary ? "salary-required-message" : undefined}
            value={values[field.key]} onChange={(e) => setValues({ ...values, [field.key]: e.target.value })} />
        </label>)}</div>
        {action === "approve" && !validBasicSalary && <p id="salary-required-message" className="text-sm text-status-danger">{employeeMessage("SALARY_REQUIRED", ar)}</p>}
        <p className="font-semibold">{t("Gross salary", "إجمالي الراتب")}: {total === null ? "—" : `${total / BigInt(100)}.${String(total % BigInt(100)).padStart(2, "0")} SAR`}</p>
        <label className="flex items-center gap-2"><input type="checkbox" checked={values.gosiApplicable}
          onChange={(e) => setValues({ ...values, gosiApplicable: e.target.checked })} />{t("GOSI applicable", "خاضع للتأمينات")}</label>
        {action === "approve" && <><div className="grid gap-3 sm:grid-cols-2">
          <label>{t("Joining date", "تاريخ الالتحاق")}<input type="date" className={inputClass} value={joiningDate} onChange={(event) => setJoiningDate(event.target.value)} /></label>
          <label>{t("Saudi IBAN", "الآيبان السعودي")}<input dir="ltr" maxLength={34} className={inputClass} value={bankIban} onChange={(event) => setBankIban(event.target.value)} /></label>
        </div><label className="flex items-center gap-2"><input type="checkbox" checked={isSaudiNational} onChange={(event) => setIsSaudiNational(event.target.checked)} />{t("Saudi national", "مواطن سعودي")}</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={gosiExcluded} onChange={(event) => setGosiExcluded(event.target.checked)} />{t("GOSI excluded", "مستثنى من التأمينات")}</label></>}
      </>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={`${buttonClass} bg-brand-gold text-brand-navy`} disabled={busy || (action === "approve" && (!validBasicSalary || total === null))}>{action === "approve" ? t("Confirm Approve", "تأكيد الموافقة") : t("Confirm", "تأكيد")}</button>
        <button type="button" className={buttonClass} disabled={busy} onClick={onClose}>{t("Cancel", "إلغاء")}</button>
      </div>
    </form>
  </dialog>;
}
