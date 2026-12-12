export const ID_CARD_WIDTH_MM = 54;
export const ID_CARD_HEIGHT_MM = 85.6;
export const ID_CARD_DPI = 300;
export const ID_CARD_WIDTH_PX = Math.round(ID_CARD_WIDTH_MM * ID_CARD_DPI / 25.4);
export const ID_CARD_HEIGHT_PX = Math.round(ID_CARD_HEIGHT_MM * ID_CARD_DPI / 25.4);
export const ID_CARD_QR_MM = 17;
export const ID_CARDS_PER_A4 = 8;

export type IdCardMode = "A4" | "PVC";
export type IdCardReason = "ISSUE" | "REPLACEMENT";

export function idCardSheetPosition(index: number): { x: number; y: number } {
  if (!Number.isInteger(index) || index < 0 || index >= ID_CARDS_PER_A4) {
    throw new RangeError("Invalid employee card position");
  }
  return { x: 21 + (index % 3) * 57, y: Number((17.1 + Math.floor(index / 3) * 88.6).toFixed(1)) };
}

export function idCardSheets<T>(cards: readonly T[]): T[][] {
  const pages: T[][] = [];
  for (let index = 0; index < cards.length; index += ID_CARDS_PER_A4) {
    pages.push(cards.slice(index, index + ID_CARDS_PER_A4));
  }
  return pages;
}

export function validIdCardTemplate(template: {
  orientation: string;
  widthMm: { equals(value: number): boolean };
  heightMm: { equals(value: string): boolean };
  qrFormat: string;
}): boolean {
  return template.orientation === "PORTRAIT" && template.widthMm.equals(54) &&
    template.heightMm.equals("85.6") && template.qrFormat === "TEXT";
}
