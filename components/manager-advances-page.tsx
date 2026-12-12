"use client";

import { useEffect, useState } from "react";
import { useLanguage, useManagerDashboard } from "@/components/app-shell";
import { buttonClass, inputClass } from "@/components/company-shared";

type Employee = { id: string; shopId: string; empCode: string; nameEn: string; nameAr: string };
type Row = { id: string; shopId: string; advanceDate: string; totalAmount: string; employee: Omit<Employee, "id" | "shopId"> };
function today() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }

export function ManagerAdvancesPage() {
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const { shops, selectedShop } = useManagerDashboard();
  const [data, setData] = useState<{ employees: Employee[]; rows: Row[] } | null>(null);
  const [shopId, setShopId] = useState(""), [empId, setEmpId] = useState(""), [date, setDate] = useState(today), [amount, setAmount] = useState(""), [remarks, setRemarks] = useState("");
  const [revision, setRevision] = useState(0), [error, setError] = useState(""), [busy, setBusy] = useState(false), [success, setSuccess] = useState(false);
  const currentShop = shopId || selectedShop?.id || "";
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/manager-advances", { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json() as Promise<{ employees: Employee[]; rows: Row[] }>;
    }).then(setData).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load advances:", cause); setError("load"); } });
    return () => controller.abort();
  }, [revision]);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setSuccess(false);
    try {
      const response = await fetch("/api/manager-advances", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ shopId: currentShop, empId, date, amount, remarks }) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setEmpId(""); setAmount(""); setRemarks(""); setSuccess(true); setRevision((n) => n + 1);
    } catch (cause) { console.error("Could not record advance:", cause); setError("save"); }
    finally { setBusy(false); }
  }
  return <section className="mx-auto max-w-4xl space-y-4">
    <h1 className="text-2xl font-bold">{t("Salary advance", "سلفة راتب")}</h1>
    {error && <p role="alert" className="text-status-danger">{t("Could not complete the request. Check the details and try again.", "تعذر إكمال العملية. تحقق من البيانات وحاول مجددًا.")}</p>}
    {success && <p role="status" className="text-status-success">{t("Advance recorded.", "تم تسجيل السلفة.")}</p>}
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-border bg-surface p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label>{t("Shop", "الفرع")}<select className={inputClass} required value={currentShop} onChange={(e) => { setShopId(e.target.value); setEmpId(""); }}>
          <option value="">{t("Select shop", "اختر الفرع")}</option>{shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</option>)}</select></label>
        <label>{t("Employee", "الموظف")}<select className={inputClass} required value={empId} onChange={(e) => setEmpId(e.target.value)}>
          <option value="">{t("Select employee", "اختر الموظف")}</option>{data?.employees.filter((employee) => employee.shopId === currentShop).map((employee) =>
            <option key={employee.id} value={employee.id}>{employee.empCode} — {ar ? employee.nameAr : employee.nameEn}</option>)}</select></label>
        <label>{t("Date", "التاريخ")}<input className={inputClass} type="date" required max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label>{t("Amount (SAR)", "المبلغ (ر.س)")}<input className={inputClass} inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="sm:col-span-2">{t("Remarks", "ملاحظات")}<input className={inputClass} maxLength={2000} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
      </div><button className={buttonClass} disabled={busy || !data}>{t("Save", "حفظ")}</button>
    </form>
    <article className="rounded-xl border border-border bg-surface p-4"><h2 className="text-lg font-bold">{t("Recent advances", "أحدث السلف")}</h2>
      {data?.rows.length ? <ul className="divide-y divide-border">{data.rows.map((row) => <li key={row.id} className="flex flex-wrap justify-between gap-2 py-3">
        <span>{row.employee.empCode} — {ar ? row.employee.nameAr : row.employee.nameEn}</span><span>{row.advanceDate.slice(0, 10)} · {row.totalAmount} {t("SAR", "ر.س")}</span></li>)}</ul>
        : <p className="mt-2 text-muted">{t("No recent advances.", "لا توجد سلف حديثة.")}</p>}</article>
  </section>;
}
