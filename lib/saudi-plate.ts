export const SAUDI_PLATE_LETTERS = [
  ["A", "أ"], ["B", "ب"], ["J", "ح"], ["D", "د"], ["R", "ر"],
  ["S", "س"], ["X", "ص"], ["T", "ط"], ["E", "ع"], ["G", "ق"],
  ["K", "ك"], ["L", "ل"], ["Z", "م"], ["N", "ن"], ["H", "هـ"],
  ["U", "و"], ["V", "ى"],
] as const;

export type SaudiPlate = { digits: string; englishLetters: string; arabicLetters: string };

const ENGLISH_TO_ARABIC = new Map<string, string>(SAUDI_PLATE_LETTERS.map(([english, arabic]) => [english, arabic]));
const ARABIC_TO_ENGLISH = new Map<string, string>(SAUDI_PLATE_LETTERS.map(([english, arabic]) => [arabic, english]));

export function normalizePlateDigits(value: string): string {
  return value.replace(/[٠١٢٣٤٥٦٧٨٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[^0-9]/g, "").slice(0, 4);
}

export function toArabicDigits(value: string): string {
  return normalizePlateDigits(value).replace(/\d/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[Number(digit)]);
}

export function normalizeSaudiPlateLetter(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^[A-Za-z]$/.test(trimmed)) {
    const english = trimmed.toUpperCase();
    return ENGLISH_TO_ARABIC.has(english) ? english : null;
  }
  const withoutTatweel = trimmed.replace(/ـ/g, "");
  if (ARABIC_TO_ENGLISH.has(withoutTatweel)) return ARABIC_TO_ENGLISH.get(withoutTatweel)!;
  if (withoutTatweel === "ه") return "H";
  return null;
}

export function parseSaudiPlate(value: string): SaudiPlate | null {
  const compact = value.trim().replace(/ـ/g, "").replace(/[\u0660-\u0669]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
  const match = compact.match(/^([0-9]{1,4})\s*[-\s]?\s*([A-Za-zأبحدرسصطعقكلمنهـوى]{3})$/);
  if (!match) return null;
  const englishLetters = [...match[2]].map(normalizeSaudiPlateLetter).join("");
  if (englishLetters.length !== 3) return null;
  const digits = normalizePlateDigits(match[1]);
  if (!digits) return null;
  return formatSaudiPlate(digits, englishLetters);
}

export function formatSaudiPlate(digits: string, letters: string): SaudiPlate | null {
  const normalizedDigits = normalizePlateDigits(digits);
  if (!normalizedDigits) return null;
  const characters = [...letters.replace(/[\sـ]/g, "")];
  if (characters.length !== 3) return null;
  const normalizedEnglish = characters.map(normalizeSaudiPlateLetter);
  if (normalizedEnglish.some((letter) => !letter)) return null;
  const englishLetters = normalizedEnglish.join("");
  const arabicLetters = [...englishLetters].map((letter) => ENGLISH_TO_ARABIC.get(letter)!).join("");
  return { digits: normalizedDigits, englishLetters, arabicLetters };
}

export function formatSaudiPlateStorage(digits: string, letters: string): { english: string; arabic: string } | null {
  const plate = formatSaudiPlate(digits, letters);
  if (!plate) return null;
  return {
    english: `${plate.digits} ${plate.englishLetters}`,
    arabic: `${toArabicDigits(plate.digits)} ${plate.arabicLetters}`,
  };
}

export function plateFromValues(numberPlateEn: string, numberPlateAr: string): SaudiPlate | null {
  return parseSaudiPlate(numberPlateEn) ?? parseSaudiPlate(numberPlateAr);
}
