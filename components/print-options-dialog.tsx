"use client";

import { useEffect, useRef, useState } from "react";
import { buttonClass } from "@/components/company-shared";
import { defaultPrintOrientation, idCardSheetPageRule, labelPageRule, printPageRule, printTimestamp, type PrintOrientation } from "@/lib/print";
import { profileFields, profileSections, profileSelection, type ProfileKey, type ProfileSelection } from "@/lib/employee-profile";

type Option = { label: string; elements: Element[]; selected: boolean };
type Options = { headers: Element[]; summaries: Element[]; signatures: Element[]; columns: Option[]; sections: Option[]; labelSheet: boolean; idCardSheet: boolean };

export function EmployeeProfileOptions({ language, external, selection, onChange, onPrint, onClose }: {
  language: "en" | "ar"; external: boolean; selection: ProfileSelection;
  onChange: (selection: ProfileSelection) => void; onPrint: () => void; onClose: () => void;
}) {
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const group = (items: readonly { key: ProfileKey; en: string; ar: string }[]) => <div className="grid gap-2 sm:grid-cols-2">
    {items.filter((item) => item.key !== "external" || external).map((item) => <label key={item.key} className="flex items-center gap-2">
      <input type="checkbox" checked={selection[item.key]} onChange={(event) => onChange({ ...selection, [item.key]: event.target.checked })} />
      {ar ? item.ar : item.en}
    </label>)}
  </div>;
  return <div role="dialog" aria-modal="true" aria-labelledby="profile-options-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 print:hidden">
    <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-border bg-surface p-6 text-foreground shadow-xl">
      <h2 id="profile-options-title" className="mb-4 text-xl font-bold">{t("Employee profile print options", "خيارات طباعة ملف الموظف")}</h2>
      <div className="mb-4 flex flex-wrap gap-2">
        <button type="button" className={buttonClass} onClick={() => onChange(profileSelection("all", external))}>{t("Select all", "تحديد الكل")}</button>
        <button type="button" className={buttonClass} onClick={() => onChange(profileSelection("basic", external))}>{t("Basic only", "الأساسيات فقط")}</button>
      </div>
      <div className="space-y-4">
        <fieldset><legend className="mb-2 font-semibold">{t("Individual profile fields", "بيانات الموظف")}</legend>{group(profileFields)}</fieldset>
        <fieldset><legend className="mb-2 font-semibold">{t("Profile sections", "أقسام الملف")}</legend>{group(profileSections)}</fieldset>
      </div>
      <div className="mt-6 flex gap-2"><button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={onPrint}>{t("Print now", "اطبع الآن")}</button>
        <button type="button" className={buttonClass} onClick={onClose}>{t("Cancel", "إلغاء")}</button></div>
    </div>
  </div>;
}

function collectOptions(): Options {
  const layouts = Array.from(document.querySelectorAll("[data-print-layout]"));
  const columns = new Map<string, Element[]>();
  for (const table of layouts.flatMap((layout) => Array.from(layout.querySelectorAll("table")))) {
    const headings = table.querySelector("thead tr");
    if (!headings) continue;
    Array.from(headings.children).forEach((heading, index) => {
      const label = heading.textContent?.trim();
      if (!label || heading.classList.contains("print:hidden")) return;
      const cells = Array.from(table.querySelectorAll("tr")).flatMap((row) => {
        const cell = row.children.item(index);
        return cell && (!(cell instanceof HTMLTableCellElement) || cell.colSpan === 1) ? [cell] : [];
      });
      columns.set(label, [...(columns.get(label) ?? []), ...cells]);
    });
  }
  const sections = new Map<string, Element[]>();
  layouts.flatMap((layout) => Array.from(layout.querySelectorAll("[data-print-section]"))).forEach((section) => {
    const label = section.getAttribute("data-print-section");
    if (label) sections.set(label, [...(sections.get(label) ?? []), section]);
  });
  const makeOptions = (items: Map<string, Element[]>) => Array.from(items, ([label, elements]) => ({ label, elements, selected: true }));
  const find = (selector: string) => layouts.flatMap((layout) => Array.from(layout.querySelectorAll(selector)));
  return { headers: find(".print-layout__company-header"), summaries: find("[data-print-summary]"),
    signatures: find("[data-print-signatures]"), columns: makeOptions(columns), sections: makeOptions(sections),
    labelSheet: layouts.length > 0 && layouts.every((layout) => layout.hasAttribute("data-label-sheet")),
    idCardSheet: layouts.length > 0 && layouts.every((layout) => layout.hasAttribute("data-id-card-sheet")) };
}

export function PrintOptionsDialog({ language }: { language: "en" | "ar" }) {
  const [options, setOptions] = useState<Options | null>(null);
  const [header, setHeader] = useState(true);
  const [summary, setSummary] = useState(true);
  const [signatures, setSignatures] = useState(true);
  const [orientation, setOrientation] = useState<PrintOrientation>("portrait");
  const excluded = useRef<Element[]>([]);
  const pageStyle = useRef<HTMLStyleElement | null>(null);
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;

  useEffect(() => {
    const clear = () => {
      excluded.current.forEach((element) => element.removeAttribute("data-print-excluded")); excluded.current = [];
      pageStyle.current?.remove(); pageStyle.current = null;
    };
    const timestamp = () => {
      const value = printTimestamp(language);
      document.querySelectorAll("[data-print-timestamp]").forEach((element) => { element.textContent = value; });
    };
    const open = (event: Event) => {
      event.preventDefault();
      clear();
      setHeader(true); setSummary(true); setSignatures(true);
      const next = collectOptions();
      setOrientation(defaultPrintOrientation(next.columns.length, next.sections.length > 0));
      setOptions(next);
    };
    window.addEventListener("shehry:print-options", open);
    window.addEventListener("beforeprint", timestamp);
    window.addEventListener("afterprint", clear);
    return () => { window.removeEventListener("shehry:print-options", open); window.removeEventListener("beforeprint", timestamp); window.removeEventListener("afterprint", clear); clear(); };
  }, [language]);

  if (!options) return null;
  const toggle = (group: "columns" | "sections", index: number) => setOptions((previous) => previous && ({
    ...previous, [group]: previous[group].map((item, i) => i === index ? { ...item, selected: !item.selected } : item),
  }));
  const print = () => {
    const current = collectOptions();
    const deselected = (group: "columns" | "sections") => current[group]
      .filter((item) => options[group].some((previous) => previous.label === item.label && !previous.selected))
      .flatMap((item) => item.elements);
    const hidden = [...(!header ? current.headers : []), ...(!summary ? current.summaries : []),
      ...(!signatures ? current.signatures : []), ...deselected("columns"), ...deselected("sections")];
    excluded.current = hidden;
    hidden.forEach((element) => element.setAttribute("data-print-excluded", ""));
    const style = document.createElement("style");
    style.textContent = current.labelSheet ? labelPageRule() : current.idCardSheet ? idCardSheetPageRule() : printPageRule(orientation);
    document.head.appendChild(style);
    pageStyle.current = style;
    const value = printTimestamp(language);
    document.querySelectorAll("[data-print-timestamp]").forEach((element) => { element.textContent = value; });
    setOptions(null);
    window.print();
  };
  const check = (label: string, checked: boolean, onChange: () => void) =>
    <label className="flex items-center gap-2"><input type="checkbox" checked={checked} onChange={onChange} />{label}</label>;
  return <div role="dialog" aria-modal="true" aria-labelledby="print-options-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 print:hidden">
    <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-border bg-surface p-6 text-foreground shadow-xl">
      <h2 id="print-options-title" className="mb-4 text-xl font-bold">{t("Print options", "خيارات الطباعة")}</h2>
      <div className="space-y-3">
        {options.labelSheet || options.idCardSheet ? <p>{t("Print at actual size (100%) and turn off browser headers and footers.", "اطبع بالحجم الفعلي (١٠٠٪) وأوقف ترويسة المتصفح وتذييله.")}</p> : <>
        {options.columns.length > 0 && options.sections.length === 0 && <fieldset><legend className="mb-2 font-semibold">{t("Orientation", "اتجاه الصفحة")}</legend>
          <div className="flex gap-5">{(["portrait", "landscape"] as const).map((value) => <label key={value} className="flex items-center gap-2">
            <input type="radio" name="print-orientation" checked={orientation === value} onChange={() => setOrientation(value)} />
            {value === "portrait" ? t("Portrait", "عمودي") : t("Landscape", "أفقي")}</label>)}</div></fieldset>}
        {check(t("Company header & logo", "بيانات الشركة والشعار"), header, () => setHeader(!header))}
        {check(t("Summary", "الملخص"), summary, () => setSummary(!summary))}
        {check(t("Prepared / approved signatures", "توقيع الإعداد والاعتماد"), signatures, () => setSignatures(!signatures))}
        {options.sections.length > 0 && <fieldset><legend className="mb-2 font-semibold">{t("Sections", "الأقسام")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">{options.sections.map((item, index) => <div key={item.label}>{check(item.label, item.selected, () => toggle("sections", index))}</div>)}</div></fieldset>}
        {options.columns.length > 0 && <fieldset><legend className="mb-2 font-semibold">{t("Table columns", "أعمدة الجدول")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">{options.columns.map((item, index) => <div key={item.label}>{check(item.label, item.selected, () => toggle("columns", index))}</div>)}</div></fieldset>}
        </>}
      </div>
      <div className="mt-6 flex gap-2"><button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={print}>{t("Print now", "اطبع الآن")}</button>
        <button type="button" className={buttonClass} onClick={() => setOptions(null)}>{t("Cancel", "إلغاء")}</button></div>
    </div>
  </div>;
}
