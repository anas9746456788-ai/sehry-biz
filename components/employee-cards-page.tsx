"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { useLanguage } from "@/components/app-shell";
import { useCompanyLabels } from "@/components/company-labels";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import { cardSheets } from "@/lib/employee-cards";
import { exportToPdf, exportToXlsx } from "@/lib/exports";

type Named = { nameEn: string; nameAr: string };
type Employee = Named & { id: string; empCode: string; nationalIdNo: string | null; phone: string; email: string | null; photoUrl: string | null;
  jobPosition: Named; shop: Named & { companyId: string; company: Named & { id: string; companySlot: number; logoUrl: string | null } } };
type Issued = { employee: Employee; serial: string; qr: string };
type Mode = "A4" | "PVC";

const cardStyle: CSSProperties = { boxSizing: "border-box", width: "54mm", height: "85.6mm", padding: "1.6mm",
  backgroundColor: "#ffffff", color: "#0b1f3a", border: "1px solid #cbd5e1", fontFamily: "Arial, sans-serif",
  display: "flex", flexDirection: "column", justifyContent: "space-between", overflow: "hidden" };
const bounded: CSSProperties = { overflow: "hidden", overflowWrap: "anywhere", lineHeight: 1.08 };

function EmployeeCard({ card, ar }: { card: Issued; ar: boolean }) {
  const { employee, qr } = card;
  const text = (en: string, arabic: string) => ar ? arabic : en;
  const fields = [
    [text("ID", "الرقم"), employee.empCode], [text("Iqama", "الإقامة"), employee.nationalIdNo || "—"],
    [text("Phone", "الجوال"), employee.phone], [text("Email", "البريد"), employee.email || "—"],
  ];
  return <div data-employee-card style={cardStyle} dir={ar ? "rtl" : "ltr"}>
    <div data-card-divider style={{ height: "9mm", display: "flex", alignItems: "center", gap: "1mm", borderBottom: "1px solid #c89b3c" }}>
      {employee.shop.company.logoUrl && <Image src={employee.shop.company.logoUrl} alt="" width={100} height={80} unoptimized
        style={{ width: "10mm", height: "7mm", objectFit: "contain", flexShrink: 0 }} />}
      <strong data-card-text style={{ ...bounded, fontSize: "9px", maxHeight: "8mm", flex: 1 }}>{ar ? employee.shop.company.nameAr : employee.shop.company.nameEn}</strong>
    </div>
    <div style={{ height: "18mm", display: "flex", alignItems: "center", justifyContent: "center" }}>
      {employee.photoUrl ? <Image src={employee.photoUrl} alt="" width={140} height={180} unoptimized
        style={{ width: "14mm", height: "17mm", objectFit: "cover", border: "1px solid #cbd5e1" }} /> :
        <div style={{ width: "14mm", height: "17mm", border: "1px solid #cbd5e1", display: "grid", placeItems: "center", fontSize: "7px" }}>{text("No photo", "لا توجد صورة")}</div>}
    </div>
    <div data-card-text style={{ ...bounded, maxHeight: "8mm", textAlign: "center", fontSize: "10px", fontWeight: 700 }}>
      {ar ? employee.nameAr : employee.nameEn}
    </div>
    <div style={{ height: "26mm", display: "grid", gridTemplateRows: "repeat(4, 1fr)", gap: "0.4mm", fontSize: "8px" }}>
      {fields.map(([label, value]) => <div key={label} style={{ display: "grid", gridTemplateColumns: "10mm 1fr", gap: "1mm", alignItems: "center", minHeight: 0 }}>
        <strong>{label}</strong><span data-card-text dir="ltr" style={{ ...bounded, maxHeight: "6mm", fontVariantNumeric: "tabular-nums" }}>{value}</span>
      </div>)}
    </div>
    <div data-card-divider style={{ height: "18mm", display: "flex", alignItems: "center", justifyContent: "center", borderTop: "1px solid #c89b3c" }}>
      <Image src={qr} alt={text("Card QR code", "رمز البطاقة")} width={370} height={370} unoptimized style={{ width: "17mm", height: "17mm" }} />
    </div>
  </div>;
}

export function EmployeeCardsPage() {
  const { language } = useLanguage();
  const { companies } = useCompanyLabels();
  const ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]), [scope, setScope] = useState("all"), [search, setSearch] = useState("");
  const [mode, setMode] = useState<Mode>("A4"), [cards, setCards] = useState<Issued[]>([]), [preparedMode, setPreparedMode] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/employee-cards", { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(`Employee cards request failed (${response.status})`);
      return response.json() as Promise<{ employees: Employee[] }>;
    }).then((data) => setEmployees(data.employees)).catch((cause: unknown) => {
      if (!controller.signal.aborted) { console.error("Could not load employee cards:", cause); setError("load"); }
    });
    return () => controller.abort();
  }, []);
  const visible = useMemo(() => (employees ?? []).filter((employee) => {
    const query = search.trim().toLocaleLowerCase();
    return (scope === "all" || `slot${employee.shop.company.companySlot}` === scope) &&
      [employee.empCode, employee.nameEn, employee.nameAr, employee.shop.nameEn, employee.shop.nameAr]
        .some((value) => value.toLocaleLowerCase().includes(query));
  }), [employees, scope, search]);
  const chosen = useMemo(() => (employees ?? []).filter((employee) => selected.includes(employee.id)), [employees, selected]);
  const reset = () => { setCards([]); setPreparedMode(null); };
  async function prepare() {
    if (!chosen.length) return;
    setBusy(true); setError(""); reset();
    try {
      const response = await fetch("/api/employee-cards", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeIds: chosen.map((employee) => employee.id), mode }) });
      if (!response.ok) throw new Error(`Card preparation failed (${response.status})`);
      const data = await response.json() as { cards: { employee: Employee; serial: string }[] };
      const QRCode = await import("qrcode");
      const issued: Issued[] = [];
      for (const card of data.cards) {
        const qr = await QRCode.toDataURL(card.serial, { errorCorrectionLevel: "M", margin: 4, width: 370 });
        issued.push({ ...card, qr });
      }
      setCards(issued); setPreparedMode(mode);
    } catch (cause) { console.error("Could not prepare employee cards:", cause); setError("prepare"); }
    finally { setBusy(false); }
  }
  async function download() {
    if (!preparedMode) return;
    setBusy(true); setError("");
    try {
      const elements = Array.from(document.querySelectorAll<HTMLElement>("[data-employee-card]"));
      if (elements.length !== cards.length) throw new Error("Card preview is incomplete");
      const { downloadEmployeeCards } = await import("@/lib/employee-card-pdf");
      await downloadEmployeeCards(elements, preparedMode);
    } catch (cause) {
      console.error("Could not export employee cards:", cause);
      setError(cause instanceof Error && cause.message === "CARD_TEXT_OVERFLOW" ? "overflow" : "download");
    } finally { setBusy(false); }
  }
  async function print() {
    setBusy(true); setError("");
    try {
      const elements = Array.from(document.querySelectorAll<HTMLElement>("[data-employee-card]"));
      if (elements.length !== cards.length) throw new Error("Card preview is incomplete");
      const { validateEmployeeCards } = await import("@/lib/employee-card-pdf");
      await validateEmployeeCards(elements);
      exportToPdf();
    } catch (cause) {
      console.error("Could not print employee cards:", cause);
      setError(cause instanceof Error && cause.message === "CARD_TEXT_OVERFLOW" ? "overflow" : "download");
    } finally { setBusy(false); }
  }
  async function excel() {
    try {
      await exportToXlsx({ fileName: "employee-id-cards", sheetName: "Employees",
        columns: [{ key: "code", header: t("Employee ID", "رقم الموظف") }, { key: "name", header: t("Name", "الاسم"), width: 30 },
          { key: "iqama", header: t("Iqama", "الإقامة"), width: 18 }, { key: "phone", header: t("Phone", "الجوال"), width: 18 },
          { key: "email", header: t("Email", "البريد الإلكتروني"), width: 30 }, { key: "shop", header: t("Shop", "المحل"), width: 25 },
          { key: "company", header: t("Company", "الشركة"), width: 30 }],
        rows: chosen.map((employee) => ({ code: employee.empCode, name: ar ? employee.nameAr : employee.nameEn, iqama: employee.nationalIdNo,
          phone: employee.phone, email: employee.email, shop: ar ? employee.shop.nameAr : employee.shop.nameEn,
          company: ar ? employee.shop.company.nameAr : employee.shop.company.nameEn })) });
    } catch (cause) { console.error("Could not export employee cards:", cause); setError("download"); }
  }
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
      <h1 className="text-2xl font-bold">{t("Employee ID cards", "بطاقات الموظفين")}</h1>
      <button type="button" className={buttonClass} disabled={!chosen.length || busy} onClick={excel}>{t("Export Excel", "تصدير Excel")}</button>
    </div>
    {error && <p role="alert" className="text-status-danger print:hidden">{error === "overflow" ?
      t("Some card details do not fit. Update the employee or company record and prepare the cards again.", "بعض بيانات البطاقة لا تتسع. حدّث بيانات الموظف أو الشركة ثم أعد إعداد البطاقات.") :
      t("The request could not be completed. Please try again.", "تعذر إكمال الطلب. حاول مرة أخرى.")}</p>}
    {!employees && !error && <p className="print:hidden">{t("Loading…", "جارٍ التحميل…")}</p>}
    {employees && <div className="grid gap-4 xl:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)]">
      <section className="space-y-4 rounded-xl border border-border bg-surface p-4 print:hidden">
        <label className="block text-sm font-medium">{t("Company", "الشركة")}<select className={inputClass} value={scope} onChange={(event) => setScope(event.target.value)}>
          <option value="all">{t("All companies", "جميع الشركات")}</option>
          {companies.map((company) => <option key={company.id} value={`slot${company.companySlot}`}>{ar ? company.nameAr : company.nameEn}</option>)}
        </select></label>
        <label className="block text-sm font-medium">{t("Search employees", "البحث عن الموظفين")}<input className={inputClass} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <div className="flex flex-wrap justify-between gap-2 text-sm"><span>{t("Selected", "المحدد")}: {chosen.length}</span><div className="flex gap-3">
          <button type="button" disabled={busy} onClick={() => { reset(); setSelected((previous) => Array.from(new Set([...previous, ...visible.map((employee) => employee.id)]))); }}>{t("Select shown", "تحديد الظاهر")}</button>
          <button type="button" disabled={busy} onClick={() => { reset(); setSelected([]); }}>{t("Clear", "مسح")}</button></div></div>
        <div className="max-h-72 space-y-2 overflow-auto rounded-lg border border-border p-3">
          {visible.map((employee) => <label key={employee.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" disabled={busy} checked={selected.includes(employee.id)} onChange={(event) => { reset(); const checked = event.target.checked;
              setSelected((previous) => checked ? [...previous, employee.id] : previous.filter((id) => id !== employee.id)); }} />
            <span>{employee.empCode} — {ar ? employee.nameAr : employee.nameEn}<br /><span className="text-muted">{ar ? employee.shop.nameAr : employee.shop.nameEn}</span></span>
          </label>)}
          {!visible.length && <p>{t("No employees found.", "لا يوجد موظفون.")}</p>}
        </div>
        {chosen.some((employee) => !employee.photoUrl || !employee.shop.company.logoUrl) && <p className="text-sm text-muted">
          {t("Some selected employees have no photo or company logo.", "بعض الموظفين المحددين ليس لديهم صورة أو شعار شركة.")}</p>}
        <label className="block text-sm font-medium">{t("Output", "المخرجات")}<select className={inputClass} disabled={busy} value={mode} onChange={(event) => { reset(); setMode(event.target.value as Mode); }}>
          <option value="A4">{t("A4 sheet", "ورقة A4")}</option><option value="PVC">{t("Individual card PDF", "ملف بطاقة فردية PDF")}</option>
        </select></label>
        <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy disabled:opacity-50`} disabled={!chosen.length || busy || chosen.length > 500} onClick={prepare}>
          {busy ? t("Preparing…", "جارٍ الإعداد…") : t("Prepare cards", "إعداد البطاقات")}</button>
        {chosen.length > 500 && <p role="alert">{t("Select up to 500 employees at a time.", "اختر ما يصل إلى ٥٠٠ موظف في المرة الواحدة.")}</p>}
        {cards.length > 0 && <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} disabled={busy} onClick={download}>{t("Download PDF", "تنزيل PDF")}</button>
          {preparedMode === "A4" && <button type="button" className={buttonClass} disabled={busy} onClick={print}>{t("Print A4", "طباعة A4")}</button>}
        </div>}
      </section>
      <section className="min-w-0 overflow-auto rounded-xl border border-border bg-surface p-4">
        <h2 className="mb-3 font-semibold print:hidden">{t("Card preview", "معاينة البطاقات")}</h2>
        {!cards.length ? <p className="print:hidden">{t("Select employees and prepare their cards.", "اختر الموظفين وأعد بطاقاتهم.")}</p> :
          <div className="space-y-4">{cardSheets(cards).map((page, index) => <PrintLayout key={index} format="cards" title={t("Employee ID cards", "بطاقات الموظفين")}>
            <div className="card-sheet__grid">{page.map((card) => <EmployeeCard key={card.serial} card={card} ar={ar} />)}</div>
          </PrintLayout>)}</div>}
      </section>
    </div>}
  </div>;
}
