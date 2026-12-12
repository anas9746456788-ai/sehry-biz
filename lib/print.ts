export type PrintOrientation = "portrait" | "landscape";

export function defaultPrintOrientation(columnCount: number, hasSections: boolean): PrintOrientation {
  return !hasSections && columnCount >= 7 ? "landscape" : "portrait";
}

export function printPageRule(orientation: PrintOrientation): string {
  return `@page { size: A4 ${orientation}; margin: 12mm; }`;
}

export function labelPageRule(): string {
  return "@page { size: A4 portrait; margin: 0; }";
}

export function idCardSheetPageRule(): string {
  return "@page employee-id-card-sheet { size: A4 portrait; margin: 0; }";
}

export function printTimestamp(language: "en" | "ar", date = new Date()): string {
  return new Intl.DateTimeFormat(language === "ar" ? "ar-SA" : "en-GB", {
    timeZone: "Asia/Riyadh", calendar: "gregory", dateStyle: "medium", timeStyle: "short",
  }).format(date);
}
