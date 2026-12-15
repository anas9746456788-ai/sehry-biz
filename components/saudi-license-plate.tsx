"use client";

import { useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import {
  formatSaudiPlate,
  normalizePlateDigits,
  normalizeSaudiPlateLetter,
  toArabicDigits,
  plateFromValues,
  type SaudiPlate,
} from "@/lib/saudi-plate";

export function SaudiPlateBadge({ plate, compact = false }: { plate: SaudiPlate | null; compact?: boolean }) {
  if (!plate) return null;
  return (
    <div dir="ltr" className={`inline-grid min-w-[8.5rem] overflow-hidden rounded-md border-2 border-foreground bg-surface text-foreground ${compact ? "text-xs" : "text-sm"}`}>
      <div className="flex items-center justify-center gap-2 px-2 py-1 font-bold">
        <span className="tabular-nums">{toArabicDigits(plate.digits)}</span>
        <span>{plate.arabicLetters}</span>
      </div>
      <div className="flex items-center justify-center gap-2 border-t-2 border-foreground bg-white px-2 py-1 font-bold text-black">
        <span className="tabular-nums">{plate.digits}</span>
        <span className="tracking-[0.2em]">{plate.englishLetters}</span>
      </div>
    </div>
  );
}

export function SaudiPlateInput({
  valueEn,
  valueAr,
  onChange,
  ar,
  preserveLegacy = false,
}: {
  valueEn: string;
  valueAr: string;
  onChange: (english: string, arabic: string) => void;
  ar: boolean;
  preserveLegacy?: boolean;
}) {
  const parsed = useMemo(() => plateFromValues(valueEn, valueAr), [valueEn, valueAr]);
  const initialDigits = parsed?.digits ?? "";
  const initialLetters = parsed ? [...parsed.englishLetters] : ["", "", ""];
  const [digits, setDigits] = useState(initialDigits);
  const [letters, setLetters] = useState<string[]>(initialLetters);
  const [hint, setHint] = useState("");
  const [original] = useState(() => ({ valueEn, valueAr }));
  const legacy = preserveLegacy && !plateFromValues(original.valueEn, original.valueAr) && Boolean(original.valueEn || original.valueAr);
  const [replacingLegacy, setReplacingLegacy] = useState(false);
  const letterRefs = useRef<Array<HTMLInputElement | null>>([]);

  const sync = (nextDigits: string, nextLetters: string[]) => {
    const plate = formatSaudiPlate(nextDigits, nextLetters.join(""));
    if (plate) onChange(`${plate.digits} ${plate.englishLetters}`, `${toArabicDigits(plate.digits)} ${plate.arabicLetters}`);
  };

  function setDigit(value: string) {
    const next = normalizePlateDigits(value);
    setDigits(next);
    setHint("");
    sync(next, letters);
  }

  function setLetter(index: number, value: string) {
    const oneCharacter = [...value][0] ?? "";
    if (!oneCharacter) {
      const next = [...letters]; next[index] = ""; setLetters(next); setHint("");
      return;
    }
    const english = normalizeSaudiPlateLetter(oneCharacter);
    if (!english) {
      setHint(ar ? "حرف غير مسموح في لوحات المرور السعودية" : "This letter is not allowed on Saudi plates");
      return;
    }
    const next = [...letters]; next[index] = english; setLetters(next); setHint("");
    sync(digits, next);
    if (index < 2) letterRefs.current[index + 1]?.focus();
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>, startIndex: number) {
    event.preventDefault();
    const pasted = event.clipboardData.getData("text");
    const chars = [...pasted.replace(/[\s/\-ـ]/g, "")].slice(0, 3 - startIndex);
    if (!chars.length) return;
    const next = [...letters];
    for (let offset = 0; offset < chars.length; offset++) {
      const english = normalizeSaudiPlateLetter(chars[offset]);
      if (english) next[startIndex + offset] = english;
      else { setHint(ar ? "احتوى النص حرفًا غير مسموح" : "Pasted text contains an invalid letter"); return; }
    }
    setLetters(next); setHint(""); sync(digits, next);
  }

  function handleBackspace(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !letters[index] && index > 0) letterRefs.current[index - 1]?.focus();
  }

  const plate = formatSaudiPlate(digits, letters.join(""));
  if (legacy && !replacingLegacy) return <div className="space-y-2">
    <p dir="auto" className="break-words font-medium">{original.valueEn} / {original.valueAr}</p>
    <button type="button" className="rounded border border-border px-3 py-2 text-sm" onClick={() => setReplacingLegacy(true)}>
      {ar ? "استبدال اللوحة" : "Replace plate"}
    </button>
  </div>;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-end gap-3" dir="ltr">
      <label className="grid gap-1 text-sm font-medium">{ar ? "الأرقام" : "Digits"}
        <input required inputMode="numeric" maxLength={4} value={digits}
          onChange={(event) => setDigit(event.target.value)}
          className="h-12 w-24 rounded-lg border border-border bg-background text-center text-xl font-bold tabular-nums outline-brand-gold" />
      </label>
      <span className="pb-3 text-xl font-bold">—</span>
      {[0, 1, 2].map((index) => <label key={index} className="grid gap-1 text-sm font-medium">
        <span>{index + 1}</span>
        <input ref={(element) => { letterRefs.current[index] = element; }} required maxLength={1}
          value={letters[index] ?? ""}
          onChange={(event) => setLetter(index, event.target.value)}
          onPaste={(event) => handlePaste(event, index)}
          onKeyDown={(event) => handleBackspace(index, event)}
          className="h-12 w-12 rounded-lg border border-border bg-background text-center text-xl font-bold uppercase outline-brand-gold" />
      </label>)}
    </div>
    {hint && <p role="status" className="text-sm text-status-warning">{hint}</p>}
    <div><SaudiPlateBadge plate={plate} /></div>
    {legacy && <button type="button" className="rounded border border-border px-3 py-2 text-sm" onClick={() => {
      onChange(original.valueEn, original.valueAr); setDigits(""); setLetters(["", "", ""]); setHint(""); setReplacingLegacy(false);
    }}>{ar ? "الاحتفاظ باللوحة السابقة" : "Keep existing plate"}</button>}
  </div>;
}
