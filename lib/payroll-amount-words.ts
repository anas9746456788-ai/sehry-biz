const enSmall = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
  "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const enTens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const arSmall = ["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة", "عشرة",
  "أحد عشر", "اثنا عشر", "ثلاثة عشر", "أربعة عشر", "خمسة عشر", "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر"];
const arTens = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const arHundreds = ["", "مائة", "مائتان", "ثلاثمائة", "أربعمائة", "خمسمائة", "ستمائة", "سبعمائة", "ثمانمائة", "تسعمائة"];
const scales = [
  { en: "", singular: "", dual: "", plural: "" },
  { en: "thousand", singular: "ألف", dual: "ألفان", plural: "آلاف" },
  { en: "million", singular: "مليون", dual: "مليونان", plural: "ملايين" },
  { en: "billion", singular: "مليار", dual: "ملياران", plural: "مليارات" },
  { en: "trillion", singular: "تريليون", dual: "تريليونان", plural: "تريليونات" },
];

function enGroup(value: number): string {
  const parts: string[] = [];
  if (value >= 100) parts.push(`${enSmall[Math.floor(value / 100)]} hundred`);
  const rest = value % 100;
  if (rest < 20 && rest > 0) parts.push(enSmall[rest]);
  else if (rest >= 20) parts.push(`${enTens[Math.floor(rest / 10)]}${rest % 10 ? `-${enSmall[rest % 10]}` : ""}`);
  return parts.join(" ");
}

function arGroup(value: number): string {
  const parts: string[] = [];
  if (value >= 100) parts.push(arHundreds[Math.floor(value / 100)]);
  const rest = value % 100;
  if (rest < 20 && rest > 0) parts.push(arSmall[rest]);
  else if (rest >= 20) {
    const units = rest % 10;
    parts.push(units ? `${arSmall[units]} و${arTens[Math.floor(rest / 10)]}` : arTens[Math.floor(rest / 10)]);
  }
  return parts.join(" و");
}

function numberWords(value: bigint, language: "en" | "ar"): string {
  if (value === BigInt(0)) return language === "en" ? "zero" : "صفر";
  const parts: string[] = [];
  let scale = 0;
  while (value > BigInt(0)) {
    const group = Number(value % BigInt(1000));
    if (group) {
      const name = scales[scale];
      if (language === "en") parts.unshift([enGroup(group), name.en].filter(Boolean).join(" "));
      else if (scale === 0) parts.unshift(arGroup(group));
      else if (group === 1) parts.unshift(name.singular);
      else if (group === 2) parts.unshift(name.dual);
      else parts.unshift(`${arGroup(group)} ${group >= 3 && group <= 10 ? name.plural : name.singular}`);
    }
    value /= BigInt(1000);
    scale += 1;
  }
  return parts.join(language === "en" ? " " : " و");
}

export function payrollAmountInWords(amount: string): { en: string; ar: string } {
  if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(amount)) throw new Error("Invalid payroll amount");
  const [riyals, halalas = ""] = amount.split(".");
  const whole = BigInt(riyals), fractional = BigInt(halalas.padEnd(2, "0"));
  return {
    en: `Saudi riyals: ${numberWords(whole, "en")}; halalas: ${numberWords(fractional, "en")}`,
    ar: `ريال سعودي: ${numberWords(whole, "ar")}؛ هللة: ${numberWords(fractional, "ar")}`,
  };
}
