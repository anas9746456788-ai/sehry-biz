"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import QRCode from "qrcode";
import { useLanguage } from "@/components/app-shell";
import { useCompanyLabels } from "@/components/company-labels";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { idCardSheets, type IdCardMode, type IdCardReason } from "@/lib/id-cards";

type Named = { nameEn: string; nameAr: string };
type Employee = Named & {
  id: string;
  empCode: string;
  nationalIdNo: string | null;
  phone: string;
  email: string | null;
  photoUrl: string | null;
  jobPosition: Named;
  shop: Named & {
    companyId: string;
    company: Named & {
      id: string;
      companySlot: number;
      logoUrl: string | null;
      idCardTemplates: { showArabicName: boolean; showWorkingShop: boolean; showJobTitle: boolean }[];
    };
  };
};
type IssuedCard = { employee: Employee; serial: string; qr: string };
type PreparedCards = { mode: IdCardMode; cards: IssuedCard[] };

const cardStyle: CSSProperties = {
  boxSizing: "border-box",
  width: "54mm",
  height: "85.6mm",
  padding: "1.4mm",
  backgroundColor: "#FFFFFF",
  color: "#0B1F3A",
  border: "1px solid #E2E8F0",
  fontFamily: "Arial, sans-serif",
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  overflow: "hidden",
};

function EmployeeCard({ card, ar }: { card: IssuedCard; ar: boolean }) {
  const { employee, qr } = card;
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const template = employee.shop.company.idCardTemplates[0];
  const fields = [
    [t("ID", "الرقم"), employee.empCode],
    [t("Iqama", "الإقامة"), employee.nationalIdNo || "—"],
    [t("Phone", "الجوال"), employee.phone],
    [t("Email", "البريد"), employee.email || "—"],
  ];
  const primaryName = ar ? employee.nameAr : employee.nameEn;
  const secondaryName = ar ? employee.nameEn : employee.nameAr;
  return <div data-employee-id-card style={cardStyle} dir={ar ? "rtl" : "ltr"}>
    <div data-id-card-divider className="id-card__company">
      {employee.shop.company.logoUrl && <Image src={employee.shop.company.logoUrl} alt={ar ? employee.shop.company.nameAr : employee.shop.company.nameEn}
        width={100} height={70} unoptimized className="id-card__logo" />}
      <strong data-card-text className="id-card__company-name">{ar ? employee.shop.company.nameAr : employee.shop.company.nameEn}</strong>
    </div>
    <div className="id-card__photo-area">
      {employee.photoUrl
        ? <Image src={employee.photoUrl} alt={t("Employee photo", "صورة الموظف")} width={160} height={190} unoptimized className="id-card__photo" />
        : <div className="id-card__photo id-card__photo-empty">{t("No photo", "لا توجد صورة")}</div>}
    </div>
    <div className="id-card__names">
      <strong data-card-text>{primaryName}</strong>
      {template?.showArabicName && <span data-card-text dir="auto">{secondaryName}</span>}
    </div>
    {template?.showJobTitle !== false &&
      <strong data-card-text className="id-card__position">{ar ? employee.jobPosition.nameAr : employee.jobPosition.nameEn}</strong>}
    <div className="id-card__fields">
      {fields.map(([label, value]) => <div key={label} className="id-card__field">
        <strong>{label}</strong>
        <span data-card-text dir="ltr">{value}</span>
      </div>)}
      {template?.showWorkingShop !== false && <div className="id-card__field">
        <strong>{t("Shop", "المحل")}</strong>
        <span data-card-text>{ar ? employee.shop.nameAr : employee.shop.nameEn}</span>
      </div>}
    </div>
    <div data-id-card-divider className="id-card__qr-area">
      <Image src={qr} alt={t(`Card QR ${card.serial}`, `رمز البطاقة ${card.serial}`)} width={201} height={201} unoptimized className="id-card__qr" />
    </div>
  </div>;
}

function EmployeeCardSheet({ cards, ar }: { cards: IssuedCard[]; ar: boolean }) {
  return <div className="id-card-sheet__grid">
    {cards.map((card) => <EmployeeCard key={card.serial} card={card} ar={ar} />)}
  </div>;
}

export function IdCardsPage() {
  const { language } = useLanguage();
  const { companies } = useCompanyLabels();
  const ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [scope, setScope] = useState("all"), [search, setSearch] = useState("");
  const [mode, setMode] = useState<IdCardMode>("A4"), [reason, setReason] = useState<IdCardReason>("ISSUE");
  const [prepared, setPrepared] = useState<PreparedCards | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/id-cards", { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(`Employee card request failed (${response.status})`);
      return response.json() as Promise<{ employees: Employee[] }>;
    }).then((data) => setEmployees(data.employees)).catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        console.error("Could not load employee cards:", cause);
        setError("load");
      }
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
  const cardsBySheet = useMemo(() => idCardSheets(prepared?.cards ?? []), [prepared]);
  const resetPrepared = () => setPrepared(null);

  async function prepare() {
    if (!chosen.length || busy) return;
    setBusy(true);
    setError("");
    resetPrepared();
    try {
      const response = await fetch("/api/id-cards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeIds: chosen.map((employee) => employee.id), mode, reason }),
      });
      if (!response.ok) throw new Error(`Card preparation failed (${response.status})`);
      const data = await response.json() as { cards: { employee: Employee; serial: string }[] };
      const cards = await Promise.all(data.cards.map(async (card) => ({
        ...card,
        qr: await QRCode.toDataURL(card.serial, { errorCorrectionLevel: "M", margin: 4, width: 201 }),
      })));
      setPrepared({ mode, cards });
    } catch (cause) {
      console.error("Could not prepare employee cards:", cause);
      setError("prepare");
    } finally {
      setBusy(false);
    }
  }

  async function downloadPdf() {
    if (!prepared) return;
    setBusy(true);
    setError("");
    try {
      const { makeEmployeeCardsPdf } = await import("@/lib/id-card-pdf");
      const elements = Array.from(document.querySelectorAll<HTMLElement>("[data-employee-id-card]"));
      if (elements.length !== prepared.cards.length) throw new Error("Card preview is incomplete.");
      await makeEmployeeCardsPdf(elements, prepared.mode);
    } catch (cause) {
      console.error("Could not export employee card PDF:", cause);
      setError(cause instanceof Error && cause.message === "CARD_TEXT_OVERFLOW" ? "overflow" :
        cause instanceof Error && cause.message === "CARD_IMAGE_UNAVAILABLE" ? "image" : "download");
    } finally {
      setBusy(false);
    }
  }

  function printA4() {
    try {
      exportToPdf();
    } catch (cause) {
      console.error("Could not print employee cards:", cause);
      setError("download");
    }
  }

  async function exportExcel() {
    try {
      await exportToXlsx({
        fileName: "employee-id-cards",
        sheetName: "Employees",
        columns: [
          { key: "code", header: t("Employee ID", "رقم الموظف") },
          { key: "name", header: t("Name", "الاسم"), width: 30 },
          { key: "iqama", header: t("Iqama", "الإقامة"), width: 18 },
          { key: "phone", header: t("Phone", "الجوال"), width: 18 },
          { key: "email", header: t("Email", "البريد الإلكتروني"), width: 30 },
          { key: "shop", header: t("Shop", "المحل"), width: 25 },
          { key: "company", header: t("Company", "الشركة"), width: 30 },
        ],
        rows: chosen.map((employee) => ({
          code: employee.empCode,
          name: ar ? employee.nameAr : employee.nameEn,
          iqama: employee.nationalIdNo,
          phone: employee.phone,
          email: employee.email,
          shop: ar ? employee.shop.nameAr : employee.shop.nameEn,
          company: ar ? employee.shop.company.nameAr : employee.shop.company.nameEn,
        })),
      });
    } catch (cause) {
      console.error("Could not export employee card list:", cause);
      setError("download");
    }
  }

  const selectionChanged = (next: (previous: string[]) => string[]) => {
    if (!busy) {
      resetPrepared();
      setSelected(next);
    }
  };
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
      <h1 className="text-2xl font-bold">{t("Employee ID cards", "بطاقات الموظفين")}</h1>
      <button type="button" className={buttonClass} disabled={!chosen.length || busy} onClick={exportExcel}>
        {t("Export Excel", "تصدير Excel")}
      </button>
    </div>
    {error && <p role="alert" className="text-status-danger print:hidden">
      {error === "overflow" ? t("Some card details do not fit. Update the employee or company record and prepare the card again.", "بعض بيانات البطاقة لا تتسع. حدّث بيانات الموظف أو الشركة ثم أعد إعداد البطاقة.") :
        error === "image" ? t("An employee photo or company logo could not be loaded. Check the image and try again.", "تعذر تحميل صورة موظف أو شعار شركة. تحقق من الصورة وحاول مجدداً.") :
          t("The request could not be completed. Please try again.", "تعذر إكمال الطلب. حاول مرة أخرى.")}</p>}
    {!employees && !error && <p className="print:hidden">{t("Loading…", "جارٍ التحميل…")}</p>}
    {employees && <div className="grid gap-4 xl:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)]">
      <section className="space-y-4 rounded-xl border border-border bg-surface p-4 print:hidden">
        <label className="block text-sm font-medium">{t("Company", "الشركة")}
          <select className={inputClass} value={scope} disabled={busy} onChange={(event) => setScope(event.target.value)}>
            <option value="all">{t("All companies", "جميع الشركات")}</option>
            {companies.map((company) => <option key={company.id} value={`slot${company.companySlot}`}>{ar ? company.nameAr : company.nameEn}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">{t("Search employees", "البحث عن الموظفين")}
          <input className={inputClass} value={search} disabled={busy} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <div className="flex flex-wrap justify-between gap-2 text-sm">
          <span>{t("Selected", "المحدد")}: {chosen.length}</span>
          <div className="flex gap-3">
            <button type="button" disabled={busy} onClick={() => selectionChanged((previous) =>
              Array.from(new Set([...previous, ...visible.map((employee) => employee.id)])))}>{t("Select shown", "تحديد الظاهر")}</button>
            <button type="button" disabled={busy} onClick={() => selectionChanged(() => [])}>{t("Clear", "مسح")}</button>
          </div>
        </div>
        <div className="max-h-72 space-y-2 overflow-auto rounded-lg border border-border p-3">
          {visible.map((employee) => <label key={employee.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" disabled={busy} checked={selected.includes(employee.id)} onChange={(event) => {
              const checked = event.target.checked;
              selectionChanged((previous) => checked ? [...previous, employee.id] : previous.filter((id) => id !== employee.id));
            }} />
            <span>{employee.empCode} — {ar ? employee.nameAr : employee.nameEn}<br />
              <span className="text-muted">{ar ? employee.shop.nameAr : employee.shop.nameEn}</span></span>
          </label>)}
          {!visible.length && <p>{t("No active approved employees found.", "لا يوجد موظفون معتمدون ونشطون.")}</p>}
        </div>
        {chosen.some((employee) => !employee.photoUrl || !employee.shop.company.logoUrl) &&
          <p className="text-sm text-muted">{t("Some selected employees have no photo or company logo.", "بعض الموظفين المحددين ليس لديهم صورة أو شعار شركة.")}</p>}
        <label className="block text-sm font-medium">{t("Output", "المخرجات")}
          <select className={inputClass} disabled={busy} value={mode} onChange={(event) => {
            resetPrepared();
            setMode(event.target.value as IdCardMode);
          }}>
            <option value="A4">{t("A4 sheet", "ورقة A4")}</option>
            <option value="PVC">{t("Individual card PDF", "ملف بطاقة فردية PDF")}</option>
          </select>
        </label>
        <label className="block text-sm font-medium">{t("Card reason", "سبب البطاقة")}
          <select className={inputClass} disabled={busy} value={reason} onChange={(event) => {
            resetPrepared();
            setReason(event.target.value as IdCardReason);
          }}>
            <option value="ISSUE">{t("New card", "بطاقة جديدة")}</option>
            <option value="REPLACEMENT">{t("Replacement", "بديلة")}</option>
          </select>
        </label>
        <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy disabled:opacity-50`}
          disabled={!chosen.length || busy || chosen.length > 500} onClick={prepare}>
          {busy ? t("Preparing…", "جارٍ الإعداد…") : t("Prepare cards", "إعداد البطاقات")}
        </button>
        {chosen.length > 500 && <p role="alert">{t("Select up to 500 employees at a time.", "اختر ما يصل إلى ٥٠٠ موظف في المرة الواحدة.")}</p>}
        {prepared && <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} disabled={busy} onClick={downloadPdf}>{t("Download PDF", "تنزيل PDF")}</button>
          {prepared.mode === "A4" && <button type="button" className={buttonClass} disabled={busy} onClick={printA4}>{t("Print A4", "طباعة A4")}</button>}
        </div>}
        {prepared && <p className="text-xs text-muted">{t("Card preparation is recorded for reference; it does not confirm physical printing.", "يُسجل إعداد البطاقة للرجوع إليه ولا يؤكد طباعتها فعلياً.")}</p>}
      </section>
      <section className="min-w-0 overflow-auto rounded-xl border border-border bg-surface p-4">
        <h2 className="mb-3 font-semibold print:hidden">{t("Card preview", "معاينة البطاقات")}</h2>
        {!prepared?.cards.length ? <p className="print:hidden">{t("Select employees and prepare their cards.", "اختر الموظفين وأعد بطاقاتهم.")}</p> :
          prepared.mode === "PVC"
            ? <div className="id-card-preview-list">{prepared.cards.map((card) => <EmployeeCard key={card.serial} card={card} ar={ar} />)}</div>
            : <div className="space-y-4">{cardsBySheet.map((cards, index) =>
              <PrintLayout key={index} format="id-card-sheet" title={t("Employee ID cards", "بطاقات الموظفين")}>
                <EmployeeCardSheet cards={cards} ar={ar} />
              </PrintLayout>)}</div>}
      </section>
    </div>}
  </div>;
}
