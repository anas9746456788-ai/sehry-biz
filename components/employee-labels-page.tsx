"use client";

import { useEffect, useMemo, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { useCompanyLabels } from "@/components/company-labels";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import { labelFontFit, labelPages, validLabelOffset } from "@/lib/employee-labels";
import { exportToPdf, exportToXlsx } from "@/lib/exports";

type Named = { nameEn: string; nameAr: string };
type Employee = Named & { id: string; empCode: string; jobPosition: Named;
  shop: Named & { company: Named & { companySlot: number } } };
type Data = { calibration: { x: string; y: string }; employees: Employee[] };

function LabelSheets({ lines, signature, start, x, y, ar, onMeasured }: {
  lines: string[][]; signature: string; start: number; x: string; y: string; ar: boolean;
  onMeasured: (value: { signature: string; ok: boolean }) => void;
}) {
  const [fits, setFits] = useState<Record<string, { fontSize: number; scale: number }>>({});
  useEffect(() => {
    let active = true;
    document.fonts.ready.then(() => {
      if (!active) return;
      const context = document.createElement("canvas").getContext("2d");
      if (!context) { console.error("Could not measure label text."); onMeasured({ signature, ok: false }); return; }
      context.font = "14px Arial";
      const next: Record<string, { fontSize: number; scale: number }> = {};
      for (const line of lines.flat()) next[line] = labelFontFit(context.measureText(line).width, 66 * 96 / 25.4);
      setFits(next);
      onMeasured({ signature, ok: true });
    }).catch((error: unknown) => { if (active) { console.error("Could not load label fonts:", error); onMeasured({ signature, ok: false }); } });
    return () => { active = false; };
  }, [lines, signature, onMeasured]);
  const pages = labelPages(lines, start);
  return <div className="space-y-4">
    {pages.map((page, pageIndex) => <PrintLayout key={pageIndex} format="labels" title={ar ? "ملصقات الموظفين" : "Employee labels"}>
      <div className="label-sheet__grid" style={{ transform: `translate(${x}mm, ${y}mm)` }}>
        {page.map((item, index) => <div key={index} className="label-sheet__cell" dir={ar ? "rtl" : "ltr"}>
          {item?.map((line, lineIndex) => {
            const fit = fits[line];
            return <div key={lineIndex} className="label-sheet__line" style={{ fontSize: fit?.fontSize ?? 5 }}>
              <span style={{ transform: `scaleX(${fit?.scale ?? 0.1})` }}>{line || "\u00a0"}</span>
            </div>;
          })}
        </div>)}
      </div>
    </PrintLayout>)}
  </div>;
}

export function EmployeeLabelsPage() {
  const { language } = useLanguage();
  const { companies } = useCompanyLabels();
  const ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [data, setData] = useState<Data | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [scope, setScope] = useState("all"), [search, setSearch] = useState("");
  const [start, setStart] = useState("1"), [x, setX] = useState("0"), [y, setY] = useState("0");
  const [error, setError] = useState(""), [saved, setSaved] = useState(false), [busy, setBusy] = useState(false);
  const [measured, setMeasured] = useState<{ signature: string; ok: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/employee-labels", { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(`Employee labels request failed (${response.status})`);
      return response.json() as Promise<Data>;
    }).then((result) => { setData(result); setX(result.calibration.x); setY(result.calibration.y); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load employee labels:", cause); setError("load"); } });
    return () => controller.abort();
  }, []);

  const visible = useMemo(() => (data?.employees ?? []).filter((employee) => {
    const query = search.trim().toLocaleLowerCase();
    return (scope === "all" || `slot${employee.shop.company.companySlot}` === scope) &&
      [employee.empCode, employee.nameEn, employee.nameAr, employee.shop.nameEn, employee.shop.nameAr]
        .some((value) => value.toLocaleLowerCase().includes(query));
  }), [data, scope, search]);
  const chosen = useMemo(() => (data?.employees ?? []).filter((employee) => selected.includes(employee.id)), [data, selected]);
  const lines = useMemo(() => chosen.map((employee) => [
    ar ? employee.nameAr : employee.nameEn, employee.empCode,
    ar ? employee.jobPosition.nameAr : employee.jobPosition.nameEn, ar ? employee.shop.nameAr : employee.shop.nameEn,
    ar ? employee.shop.company.nameAr : employee.shop.company.nameEn,
  ]), [chosen, ar]);
  const signature = JSON.stringify(lines);
  const ready = measured?.signature === signature && measured.ok;
  const valid = validLabelOffset(x) && validLabelOffset(y) && /^\d+$/.test(start) && Number(start) >= 1 && Number(start) <= 33;
  const toggle = (id: string, checked: boolean) => {
    setMeasured(null);
    setSelected((previous) => checked ? [...previous, id] : previous.filter((item) => item !== id));
  };
  async function saveCalibration() {
    if (!validLabelOffset(x) || !validLabelOffset(y)) { setError("calibration"); return; }
    setBusy(true); setError(""); setSaved(false);
    try {
      const response = await fetch("/api/employee-labels", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ x, y }) });
      if (!response.ok) throw new Error(`Calibration request failed (${response.status})`);
      const result = await response.json() as { x: string; y: string };
      setX(result.x); setY(result.y); setSaved(true);
    } catch (cause) { console.error("Could not save calibration:", cause); setError("save"); }
    finally { setBusy(false); }
  }
  async function excel() {
    try {
      await exportToXlsx({ fileName: "employee-labels", sheetName: "Employees",
        columns: [{ key: "code", header: t("Employee ID", "رقم الموظف") }, { key: "name", header: t("Name", "الاسم"), width: 30 },
          { key: "position", header: t("Position", "المسمى الوظيفي"), width: 25 }, { key: "shop", header: t("Shop", "المحل"), width: 25 },
          { key: "company", header: t("Company", "الشركة"), width: 30 }],
        rows: chosen.map((employee) => ({ code: employee.empCode, name: ar ? employee.nameAr : employee.nameEn,
          position: ar ? employee.jobPosition.nameAr : employee.jobPosition.nameEn, shop: ar ? employee.shop.nameAr : employee.shop.nameEn,
          company: ar ? employee.shop.company.nameAr : employee.shop.company.nameEn })) });
    } catch (cause) { console.error("Could not export employee labels:", cause); setError("export"); }
  }
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
      <h1 className="text-2xl font-bold">{t("Employee labels", "ملصقات الموظفين")}</h1>
      <div className="flex gap-2"><button type="button" className={buttonClass} disabled={!chosen.length} onClick={excel}>{t("Export Excel", "تصدير Excel")}</button>
        <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy disabled:opacity-50`} disabled={!chosen.length || !valid || !ready}
          onClick={() => { try { exportToPdf(); } catch (cause) { console.error("Could not print employee labels:", cause); setError("print"); } }}>{t("Print / PDF", "طباعة / PDF")}</button></div>
    </div>
    {error && <p role="alert" className="text-status-danger print:hidden">{error === "calibration" ? t("Enter valid offsets with up to two decimal places.", "أدخل قيماً صحيحة بحد أقصى منزلتين عشريتين.") :
      t("The request could not be completed. Please try again.", "تعذر إكمال الطلب. حاول مرة أخرى.")}</p>}
    {measured?.signature === signature && !measured.ok && <p role="alert" className="text-status-danger print:hidden">{t("Could not prepare label text. Reload the page.", "تعذر إعداد نص الملصقات. أعد تحميل الصفحة.")}</p>}
    {!data && !error && <p className="print:hidden">{t("Loading…", "جارٍ التحميل…")}</p>}
    {data && <div className="grid gap-4 xl:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)]">
      <section className="space-y-4 rounded-xl border border-border bg-surface p-4 print:hidden">
        <label className="block text-sm font-medium">{t("Company", "الشركة")}<select className={inputClass} value={scope} onChange={(event) => setScope(event.target.value)}>
          <option value="all">{t("All companies", "جميع الشركات")}</option>
          {companies.map((company) => <option key={company.id} value={`slot${company.companySlot}`}>{ar ? company.nameAr : company.nameEn}</option>)}
        </select></label>
        <label className="block text-sm font-medium">{t("Search employees", "البحث عن الموظفين")}<input className={inputClass} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <div className="flex flex-wrap justify-between gap-2 text-sm"><span>{t("Selected", "المحدد")}: {chosen.length}</span>
          <div className="flex gap-3"><button type="button" onClick={() => { setMeasured(null); setSelected((previous) => Array.from(new Set([...previous, ...visible.map((item) => item.id)]))); }}>{t("Select shown", "تحديد الظاهر")}</button>
            <button type="button" onClick={() => { setMeasured(null); setSelected([]); }}>{t("Clear", "مسح")}</button></div></div>
        <div className="max-h-72 space-y-2 overflow-auto rounded-lg border border-border p-3">
          {visible.map((employee) => <label key={employee.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={selected.includes(employee.id)} onChange={(event) => toggle(employee.id, event.target.checked)} />
            <span>{employee.empCode} — {ar ? employee.nameAr : employee.nameEn}<br /><span className="text-muted">{ar ? employee.shop.nameAr : employee.shop.nameEn}</span></span>
          </label>)}
          {!visible.length && <p>{t("No employees found.", "لا يوجد موظفون.")}</p>}
        </div>
        <label className="block text-sm font-medium">{t("Start position (1–33)", "موضع البدء (١–٣٣)")}<input className={inputClass} type="number" inputMode="numeric" min="1" max="33" value={start} onChange={(event) => {
          const value = event.target.value; if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 33) setMeasured(null); setStart(value);
        }} /></label>
        <div className="grid grid-cols-2 gap-3">{([["x", x, setX], ["y", y, setY]] as const).map(([axis, value, setter]) =>
          <label key={axis} className="block text-sm font-medium">{t(`${axis.toUpperCase()} offset (mm)`, `إزاحة ${axis.toUpperCase()} (مم)`)}
            <input className={inputClass} inputMode="decimal" value={value} onChange={(event) => {
              const next = event.target.value; if (!validLabelOffset(next)) setMeasured(null); setter(next); setSaved(false);
            }} /></label>)}</div>
        <p className="text-sm text-muted">{t("Positive X moves right; positive Y moves down. Large offsets can move labels off the sheet.", "إزاحة X الموجبة نحو اليمين وY الموجبة نحو الأسفل. قد تخرج الإزاحات الكبيرة الملصقات من الورقة.")}</p>
        <button type="button" className={buttonClass} disabled={busy} onClick={saveCalibration}>{t("Save calibration", "حفظ المعايرة")}</button>
        {saved && <p role="status">{t("Calibration saved.", "تم حفظ المعايرة.")}</p>}
        {!valid && <p role="alert" className="text-status-danger">{t("Check the start position and offsets.", "تحقق من موضع البدء والإزاحات.")}</p>}
      </section>
      <section className="min-w-0 overflow-auto rounded-xl border border-border bg-surface p-4">
        <h2 className="mb-3 font-semibold print:hidden">{t("Sheet preview", "معاينة الورقة")}</h2>
        {chosen.length && valid ? <LabelSheets lines={lines} signature={signature} start={Number(start)} x={x} y={y} ar={ar} onMeasured={setMeasured} /> :
          <p className="print:hidden">{t("Select employees to preview labels.", "اختر الموظفين لمعاينة الملصقات.")}</p>}
      </section>
    </div>}
  </div>;
}
