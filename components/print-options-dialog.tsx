"use client";

import { useEffect, useRef, useState } from "react";
import { buttonClass } from "@/components/company-shared";
import { a4Dimensions, defaultPrintOrientation, idCardSheetPageRule, labelPageRule, printPageRule, printTimestamp, type PrintOrientation } from "@/lib/print";
import { profileFields, profileSections, profileSelection, type ProfileKey, type ProfileSelection } from "@/lib/employee-profile";

type Option = { label: string; elements: Element[]; selected: boolean };
type Options = { headers: Element[]; summaries: Element[]; signatures: Element[]; stamps: Element[]; columns: Option[]; sections: Option[]; labelSheet: boolean; idCardSheet: boolean };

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

function collectOptions(target?: Element | null): Options {
  const layouts = Array.from(document.querySelectorAll("[data-print-layout]"))
    .filter((layout) => !layout.closest(".print-studio") && (!target || layout === target));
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
  return { headers: find(".print-layout__company-header"), summaries: find("[data-print-summary], .print-layout__title-meta, .print-layout__title-strip > div > p, .print-metadata"),
    signatures: find("[data-print-signatures]"), stamps: find("[data-print-stamp]"), columns: makeOptions(columns), sections: makeOptions(sections),
    labelSheet: layouts.length > 0 && layouts.every((layout) => layout.hasAttribute("data-label-sheet")),
    idCardSheet: layouts.length > 0 && layouts.every((layout) => layout.hasAttribute("data-id-card-sheet")) };
}

export function PrintOptionsDialog({ language }: { language: "en" | "ar" }) {
  const [options, setOptions] = useState<Options | null>(null);
  const [header, setHeader] = useState(true);
  const [summary, setSummary] = useState(true);
  const [signatures, setSignatures] = useState(true);
  const [stamp, setStamp] = useState(true);
  const [orientation, setOrientation] = useState<PrintOrientation>("portrait");
  const [zoom, setZoom] = useState<"fit" | "75" | "100">("fit");
  const [fitScale, setFitScale] = useState(1);
  const preview = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const target = useRef<Element | null>(null);
  const onClose = useRef<(() => void) | undefined>(undefined);
  const excluded = useRef<Element[]>([]);
  const pageStyle = useRef<HTMLStyleElement | null>(null);
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;

  useEffect(() => {
    const clear = () => {
      excluded.current.forEach((element) => element.removeAttribute("data-print-excluded")); excluded.current = [];
      pageStyle.current?.remove(); pageStyle.current = null;
    };
    const afterPrint = () => { clear(); onClose.current?.(); onClose.current = undefined; target.current = null; };
    const timestamp = () => {
      const value = printTimestamp(language);
      document.querySelectorAll("[data-print-timestamp]").forEach((element) => { element.textContent = value; });
    };
    const open = (event: Event) => {
      event.preventDefault();
      clear();
      const detail = event instanceof CustomEvent ? event.detail as { target?: Element; onClose?: () => void } : undefined;
      target.current = detail?.target ?? null;
      onClose.current = detail?.onClose;
      setHeader(true); setSummary(true); setSignatures(true); setStamp(true); setZoom("fit");
      const next = collectOptions(target.current);
      setOrientation(defaultPrintOrientation(next.columns.length));
      setOptions(next);
    };
    window.addEventListener("shehry:print-options", open);
    window.addEventListener("beforeprint", timestamp);
    window.addEventListener("afterprint", afterPrint);
    return () => { window.removeEventListener("shehry:print-options", open); window.removeEventListener("beforeprint", timestamp); window.removeEventListener("afterprint", afterPrint); clear(); };
  }, [language]);

  useEffect(() => {
    if (!options || !preview.current) return;
    const hidden = [...(!header ? options.headers : []), ...(!summary ? options.summaries : []),
      ...(!signatures ? options.signatures : []), ...(!stamp ? options.stamps : []),
      ...options.columns.filter((item) => !item.selected).flatMap((item) => item.elements),
      ...options.sections.filter((item) => !item.selected).flatMap((item) => item.elements)];
    hidden.forEach((element) => element.setAttribute("data-print-excluded", ""));
    const layouts = Array.from(document.querySelectorAll("[data-print-layout]"))
      .filter((layout) => !layout.closest(".print-studio") && (!target.current || layout === target.current));
    const copies = layouts.map((layout) => layout.cloneNode(true) as HTMLElement);
    layouts.forEach((layout, index) => {
      if (layout.parentElement?.style.breakBefore === "page") copies[index].style.breakBefore = "column";
      const sourceCanvases = layout.querySelectorAll("canvas");
      copies[index].querySelectorAll("canvas").forEach((canvas, canvasIndex) => {
        const source = sourceCanvases[canvasIndex];
        if (source) canvas.getContext("2d")?.drawImage(source, 0, 0);
      });
    });
    hidden.forEach((element) => element.removeAttribute("data-print-excluded"));
    copies.forEach((copy) => copy.querySelectorAll("[data-print-timestamp]").forEach((item) => { item.textContent = printTimestamp(language); }));
    const previewElement = preview.current;
    previewElement.replaceChildren(...copies);
    return () => { previewElement.replaceChildren(); };
  }, [options, header, summary, signatures, stamp, language]);

  useEffect(() => {
    const flow = preview.current;
    const sheet = paper.current;
    if (!options || !flow || !sheet || options.labelSheet || options.idCardSheet) return;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(flow).columnGap);
      const count = Math.max(1, Math.round((flow.scrollWidth + gap) / (flow.clientWidth + gap)));
      sheet.style.setProperty("--paper-count", String(count));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(flow);
    flow.addEventListener("load", measure, true);
    void document.fonts.ready.then(() => { if (flow.isConnected) measure(); });
    return () => { observer.disconnect(); flow.removeEventListener("load", measure, true); };
  }, [options, header, summary, signatures, stamp, orientation, language]);

  useEffect(() => {
    const element = workspace.current;
    if (!options || !element) return;
    const update = () => setFitScale(Math.min(1, Math.max(0.25, (element.clientWidth - 48) / (a4Dimensions(options.labelSheet || options.idCardSheet ? "portrait" : orientation).width * 96 / 25.4))));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [options, orientation]);

  if (!options) return null;
  const toggle = (group: "columns" | "sections", index: number) => setOptions((previous) => previous && ({
    ...previous, [group]: previous[group].map((item, i) => i === index ? { ...item, selected: !item.selected } : item),
  }));
  const print = () => {
    const current = collectOptions(target.current);
    const deselected = (group: "columns" | "sections") => current[group]
      .filter((item) => options[group].some((previous) => previous.label === item.label && !previous.selected))
      .flatMap((item) => item.elements);
    const otherLayouts = target.current ? Array.from(document.querySelectorAll("[data-print-layout]"))
      .filter((layout) => !layout.closest(".print-studio") && layout !== target.current) : [];
    const hidden = [...otherLayouts, ...(!header ? current.headers : []), ...(!summary ? current.summaries : []),
      ...(!signatures ? current.signatures : []), ...(!stamp ? current.stamps : []), ...deselected("columns"), ...deselected("sections")];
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
  return <div role="dialog" aria-modal="true" aria-labelledby="print-options-title" className="print-studio fixed inset-0 z-50 flex flex-col bg-surface text-foreground print:hidden">
    <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border bg-surface px-4 py-3">
      <h2 id="print-options-title" className="me-auto text-base font-bold">{t("Print Preview Studio", "استوديو معاينة الطباعة")}</h2>
      {!options.labelSheet && !options.idCardSheet && <label className="flex items-center gap-2 text-sm">{t("Orientation", "الاتجاه")}
        <select value={orientation} onChange={(event) => setOrientation(event.target.value as PrintOrientation)} className="rounded border border-border bg-background px-2 py-1">
          <option value="portrait">{t("Portrait", "عمودي")}</option><option value="landscape">{t("Landscape", "أفقي")}</option>
        </select></label>}
      <label className="flex items-center gap-2 text-sm">{t("Zoom", "التكبير")}
        <select value={zoom} onChange={(event) => setZoom(event.target.value as "fit" | "75" | "100")} className="rounded border border-border bg-background px-2 py-1">
          <option value="fit">{t("Fit", "ملاءمة")}</option><option value="75">75%</option><option value="100">100%</option>
        </select></label>
      <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={print}>{t("Print / Save PDF", "طباعة / حفظ PDF")}</button>
      <button type="button" className={buttonClass} onClick={() => { setOptions(null); onClose.current?.(); onClose.current = undefined; target.current = null; }}>{t("Close", "إغلاق")}</button>
    </div>
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <div className="max-h-48 shrink-0 overflow-y-auto border-b border-border bg-surface p-4 text-sm md:max-h-none md:w-64 md:border-b-0 md:border-e">
      <div className="space-y-3">
        {options.labelSheet || options.idCardSheet ? <p>{t("Print at actual size (100%) and turn off browser headers and footers.", "اطبع بالحجم الفعلي (١٠٠٪) وأوقف ترويسة المتصفح وتذييله.")}</p> : <>
        {check(t("Company header & logo", "بيانات الشركة والشعار"), header, () => setHeader(!header))}
        {check(t("Filters and metadata", "التصفية والبيانات"), summary, () => setSummary(!summary))}
        {check(t("Prepared / approved signatures", "توقيع الإعداد والاعتماد"), signatures, () => setSignatures(!signatures))}
        {check(t("Company stamp", "ختم الشركة"), stamp, () => setStamp(!stamp))}
        {options.sections.length > 0 && <fieldset><legend className="mb-2 font-semibold">{t("Sections", "الأقسام")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">{options.sections.map((item, index) => <div key={item.label}>{check(item.label, item.selected, () => toggle("sections", index))}</div>)}</div></fieldset>}
        {options.columns.length > 0 && <fieldset><legend className="mb-2 font-semibold">{t("Table columns", "أعمدة الجدول")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">{options.columns.map((item, index) => <div key={item.label}>{check(item.label, item.selected, () => toggle("columns", index))}</div>)}</div></fieldset>}
        </>}
      </div>
      </div>
      <div ref={workspace} className="print-studio__workspace min-h-0 min-w-0 flex-1 overflow-auto p-6" dir={ar ? "rtl" : "ltr"}>
        <div ref={paper} className="print-studio__paper" data-orientation={orientation}
          data-paginated={!options.labelSheet && !options.idCardSheet ? "" : undefined}
          style={{ zoom: zoom === "fit" ? fitScale : Number(zoom) / 100 }}>
          <div ref={preview} className="print-studio__flow" />
        </div>
      </div>
    </div>
  </div>;
}
