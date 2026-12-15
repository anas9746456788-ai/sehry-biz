export type PrintOrientation = "portrait" | "landscape";
export const A4_PRINT_MARGIN_MM = 12;

export function a4Dimensions(orientation: PrintOrientation) {
  return orientation === "portrait" ? { width: 210, height: 297 } : { width: 297, height: 210 };
}

export function defaultPrintOrientation(columnCount: number): PrintOrientation {
  return columnCount >= 7 ? "landscape" : "portrait";
}

export function printPageRule(orientation: PrintOrientation): string {
  return `@page { size: A4 ${orientation}; margin: ${A4_PRINT_MARGIN_MM}mm; }`;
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
