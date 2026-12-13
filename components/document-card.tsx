"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass } from "@/components/company-shared";

export function DocumentCard({ label, file, url, allowPdf = false, galleryLabel, onChoose, onRemove }: {
  label: string; file?: File | null; url?: string | null; allowPdf?: boolean;
  galleryLabel?: string;
  onChoose: (file: File) => void; onRemove: () => void;
}) {
  const { language } = useLanguage(), ar = language === "ar";
  const [choosing, setChoosing] = useState(false), [preview, setPreview] = useState("");
  const camera = useRef<HTMLInputElement>(null), gallery = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    const timer = window.setTimeout(() => setPreview(objectUrl), 0);
    return () => { window.clearTimeout(timer); URL.revokeObjectURL(objectUrl); };
  }, [file]);
  const source = file ? preview : url;
  const isPdf = file ? file.type === "application/pdf" : source?.endsWith(".pdf");
  function selected(event: React.ChangeEvent<HTMLInputElement>) {
    const next = event.target.files?.[0];
    event.target.value = "";
    if (next) onChoose(next);
  }
  return <div className="relative min-w-0 rounded-xl border border-border bg-background p-2">
    <button type="button" className="flex min-h-36 w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-brand-gold/60 p-2 text-sm font-semibold hover:bg-surface"
      aria-label={`${label} — ${source ? (ar ? "استبدال" : "Replace") : (ar ? "إضافة" : "Add")}`} onClick={() => setChoosing(true)}>
      {source && !isPdf ? <Image src={source} alt="" width={180} height={100} unoptimized className="h-20 w-full object-contain" />
        : <span aria-hidden="true" className="text-2xl text-brand-gold">{isPdf ? "▤" : "+"}</span>}
      <span>{label}</span>
    </button>
    {source && <button type="button" onClick={onRemove} aria-label={`${ar ? "إزالة" : "Remove"} ${label}`} className="absolute end-3 top-3 rounded-full border border-border bg-surface px-2 text-lg">×</button>}
    <input ref={camera} type="file" accept="image/png,image/jpeg,image/webp" capture="environment" hidden onChange={selected} />
    <input ref={gallery} type="file" accept={`image/png,image/jpeg,image/webp${allowPdf ? ",application/pdf" : ""}`} hidden onChange={selected} />
    {choosing && <div role="dialog" aria-label={label} className="absolute inset-1 z-10 flex flex-col items-stretch justify-center gap-2 rounded-lg border border-brand-gold bg-surface p-3 shadow-lg">
      <button type="button" className={buttonClass} onClick={() => { setChoosing(false); camera.current?.click(); }}>{ar ? "الكاميرا" : "Camera"}</button>
      <button type="button" className={buttonClass} onClick={() => { setChoosing(false); gallery.current?.click(); }}>{galleryLabel ?? (allowPdf ? (ar ? "المعرض / ملف" : "Gallery / File") : (ar ? "المعرض" : "Gallery"))}</button>
      <button type="button" className={buttonClass} onClick={() => setChoosing(false)}>{ar ? "إلغاء" : "Cancel"}</button>
    </div>}
  </div>;
}
