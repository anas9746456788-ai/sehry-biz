"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass, responseError } from "@/components/company-shared";
import { employeeStatus } from "@/components/employee-shared";
import type { JsonSafe } from "@/lib/serialize";
import type { TransferRecord } from "@/lib/transfers";

export type Transfer = JsonSafe<TransferRecord>;
type Destination = { id: string; shopCode: string; nameEn: string; nameAr: string };
export function TransferTable({ rows }: { rows: Transfer[] }) {
  const { language } = useLanguage(), ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const shop = (item: Transfer["fromShop"]) => item ? `${item.shopCode} — ${ar ? item.nameAr : item.nameEn}` : "—";
  return <div className="overflow-x-auto"><table className="w-full text-start text-sm">
    <thead><tr>{[t("Date", "التاريخ"), t("Employee", "الموظف"), t("From", "من"), t("To", "إلى"), t("Status", "الحالة"),
      t("Changed by", "بواسطة"), t("Remarks", "ملاحظات")].map((label, index) => <th className="p-2 text-start" data-print-code={index === 0 ? "" : undefined} key={label}>{label}</th>)}</tr></thead>
    <tbody>{rows.map((row) => <tr key={row.id} className="border-t border-border">
      <td className="p-2" data-print-code="">{row.effectiveDate.slice(0, 10)}</td><td className="p-2">{row.employee ? `${row.employee.empCode} — ${ar ? row.employee.nameAr : row.employee.nameEn}` : "—"}</td>
      <td className="p-2">{shop(row.fromShop)}</td><td className="p-2">{shop(row.toShop)}</td>
      <td className="p-2">{employeeStatus(row.oldStatus ?? "", ar)} → {employeeStatus(row.newStatus ?? "", ar)}</td>
      <td className="p-2">{row.changedByName ?? "—"}</td><td className="p-2">{row.remarks ?? "—"}</td>
    </tr>)}</tbody>
  </table>{!rows.length && <p className="p-3 text-muted">{t("No history.", "لا يوجد سجل.")}</p>}</div>;
}

export function TransferDialog({ employeeId, currentStatus, onClose, onDone }: {
  employeeId: string; currentStatus: string; onClose: () => void; onDone: () => void;
}) {
  const { language } = useLanguage(), ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const dialog = useRef<HTMLDialogElement>(null);
  const [shops, setShops] = useState<Destination[] | null>(null);
  const [shopId, setShopId] = useState("");
  const [status, setStatus] = useState(currentStatus);
  const [date, setDate] = useState("");
  const [remarks, setRemarks] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
    const controller = new AbortController();
    fetch(`/api/employees/${encodeURIComponent(employeeId)}/transfer-destinations`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => { if (!response.ok) throw new Error(await responseError(response)); return response.json() as Promise<Destination[]>; })
      .then(setShops).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load destinations:", cause); setError("LOAD_FAILED"); } });
    return () => controller.abort();
  }, [employeeId]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await fetch(`/api/employees/${encodeURIComponent(employeeId)}/transfers`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ toShopId: shopId, newStatus: status, effectiveDate: date, remarks }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      onDone();
    } catch (cause) {
      console.error("Could not transfer employee:", cause);
      setError(cause instanceof Error && cause.message === "NO_CHANGE" ? "NO_CHANGE" : "SAVE_FAILED");
    } finally { setBusy(false); }
  }
  return <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
    className="m-auto max-h-[90vh] w-[min(94vw,36rem)] overflow-auto rounded-xl border border-brand-gold bg-surface p-5 text-foreground backdrop:bg-black/60">
    <form onSubmit={submit} className="space-y-4">
      <h2 className="text-xl font-bold">{t("Transfer / Change status", "نقل / تغيير الحالة")}</h2>
      <p className="text-sm text-muted">{t("Changes apply immediately; the effective date is recorded for history.", "تطبق التغييرات فورًا، ويُسجل التاريخ في السجل.")}</p>
      {error && <p role="alert" className="text-status-danger">{error === "NO_CHANGE" ? t("Choose a different shop or status.", "اختر فرعًا أو حالة مختلفة.") : t("The request failed. Please try again.", "فشل الطلب. حاول مرة أخرى.")}</p>}
      <label className="block">{t("Destination", "الفرع الجديد")}<select className={inputClass} value={shopId} onChange={(e) => setShopId(e.target.value)}>
        <option value="">{t("Keep current shop", "الإبقاء على الفرع الحالي")}</option>{shops?.map((shop) => <option key={shop.id} value={shop.id}>{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</option>)}</select></label>
      <label className="block">{t("Employment status", "الحالة الوظيفية")}<select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}>
        {["ACTIVE", "INACTIVE", "ON_LEAVE", "SUSPENDED", "RESIGNED", "TERMINATED"].map((item) => <option key={item} value={item}>{employeeStatus(item, ar)}</option>)}</select></label>
      <label className="block">{t("Effective date", "تاريخ السريان")}<input type="date" required className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label className="block">{t("Remarks", "ملاحظات")}<textarea maxLength={5000} className={inputClass} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
      <div className="flex gap-2"><button type="submit" className={`${buttonClass} bg-brand-gold text-brand-navy`} disabled={busy || !shops}>{t("Confirm", "تأكيد")}</button>
        <button type="button" className={buttonClass} disabled={busy} onClick={onClose}>{t("Cancel", "إلغاء")}</button></div>
    </form>
  </dialog>;
}
