export const CARD_WIDTH_MM = 54;
export const CARD_HEIGHT_MM = 85.6;
export const CARD_DPI = 300;
export const CARD_WIDTH_PX = Math.round(CARD_WIDTH_MM * CARD_DPI / 25.4);
export const CARD_HEIGHT_PX = Math.round(CARD_HEIGHT_MM * CARD_DPI / 25.4);
export const CARD_QR_MM = 17;
export const CARDS_PER_SHEET = 8;

export function cardSheets<T>(cards: readonly T[]): T[][] {
  const pages: T[][] = [];
  for (let index = 0; index < cards.length; index += CARDS_PER_SHEET) {
    pages.push(cards.slice(index, index + CARDS_PER_SHEET));
  }
  return pages;
}

export function cardSheetPosition(index: number): { x: number; y: number } {
  if (!Number.isInteger(index) || index < 0 || index >= CARDS_PER_SHEET) throw new RangeError("Invalid card position");
  return { x: 21 + (index % 3) * 57, y: 17.1 + Math.floor(index / 3) * 88.6 };
}
