"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass, responseError } from "@/components/company-shared";
import type { Option } from "@/components/employee-shared";

export type EmployeeLookupType = "nationalities" | "job-positions" | "departments";

export function EmployeeLookupDialog({ type, onClose, onCreated }: {
  type: EmployeeLookupType; onClose: () => void; onCreated: (option: Option) => Promise<void>;
}) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const ref = useRef<HTMLDialogElement>(null);
  const [nameEn, setNameEn] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [isoCode, setIsoCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<Option | null>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      let item = created;
      if (!item) {
        const response = await fetch(`/api/lookups/${type}`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nameEn, nameAr, ...(type === "nationalities" ? { isoCode } : {}) }),
        });
        if (!response.ok) throw new Error(await responseError(response));
        item = await response.json() as Option;
        setCreated(item);
      }
      await onCreated(item);
    } catch (cause) {
      console.error("Could not create or refresh employee lookup:", cause);
      setError(cause instanceof Error && cause.message === "DUPLICATE_LOOKUP" ? "DUPLICATE_LOOKUP" : "SERVER_ERROR");
    } finally { setBusy(false); }
  }
  return <dialog ref={ref} aria-labelledby="employee-lookup-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
    className="m-auto w-[min(90vw,28rem)] rounded-xl border border-brand-gold bg-surface p-5 text-foreground backdrop:bg-black/70">
    <h2 id="employee-lookup-title" className="mb-3 text-lg font-bold">{t("Add lookup", "إضافة قيمة")}</h2>
    {error && <p role="alert" className="mb-3 text-status-danger">{error === "DUPLICATE_LOOKUP"
      ? t("This name already exists.", "هذا الاسم موجود بالفعل.")
      : created ? t("Saved, but the list could not refresh. Retry.", "تم الحفظ، لكن تعذر تحديث القائمة. حاول مجددًا.")
        : t("Could not save. Please try again.", "تعذر الحفظ. حاول مجددًا.")}</p>}
    <form onSubmit={submit} className="space-y-3">
      <label className="block">{t("English name", "الاسم بالإنجليزية")}<input className={inputClass} required maxLength={100} disabled={Boolean(created)} value={nameEn} onChange={(e) => setNameEn(e.target.value)} /></label>
      <label className="block">{t("Arabic name", "الاسم بالعربية")}<input className={inputClass} required maxLength={100} disabled={Boolean(created)} value={nameAr} onChange={(e) => setNameAr(e.target.value)} /></label>
      {type === "nationalities" && <label className="block">{t("ISO code (optional)", "رمز ISO (اختياري)")}<input className={inputClass} maxLength={5} disabled={Boolean(created)} value={isoCode} onChange={(e) => setIsoCode(e.target.value)} /></label>}
      <div className="flex gap-2"><button type="submit" className={`${buttonClass} bg-brand-gold text-brand-navy`} disabled={busy}>{created ? t("Retry", "إعادة المحاولة") : t("Save", "حفظ")}</button>
        <button type="button" className={buttonClass} disabled={busy} onClick={onClose}>{t("Close", "إغلاق")}</button></div>
    </form>
  </dialog>;
}