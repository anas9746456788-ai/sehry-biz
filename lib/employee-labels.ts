export const LABELS_PER_SHEET = 33;
export const LABEL_COLUMNS = 3;
export const LABEL_WIDTH_MM = 70;
export const LABEL_HEIGHT_MM = 25.4;
export const LABEL_MARGIN_MM = 8.8;

export function labelPages<T>(items: readonly T[], startPosition: number): (T | null)[][] {
  if (!Number.isInteger(startPosition) || startPosition < 1 || startPosition > LABELS_PER_SHEET) {
    throw new RangeError("Invalid label start position");
  }
  if (!items.length) return [];
  const slots: (T | null)[] = [...Array<null>(startPosition - 1).fill(null), ...items];
  const pages: (T | null)[][] = [];
  for (let index = 0; index < slots.length; index += LABELS_PER_SHEET) {
    const page = slots.slice(index, index + LABELS_PER_SHEET);
    while (page.length < LABELS_PER_SHEET) page.push(null);
    pages.push(page);
  }
  return pages;
}

export function labelFontFit(measuredWidth: number, availableWidth: number): { fontSize: number; scale: number } {
  if (!Number.isFinite(measuredWidth) || measuredWidth < 0 || !Number.isFinite(availableWidth) || availableWidth <= 0) {
    throw new RangeError("Invalid label text width");
  }
  if (measuredWidth <= availableWidth) return { fontSize: 14, scale: 1 };
  const fontSize = Math.max(5, 14 * availableWidth / measuredWidth);
  return { fontSize, scale: Math.min(1, availableWidth / (measuredWidth * fontSize / 14)) };
}

export function validLabelOffset(value: string): boolean {
  return /^-?\d{1,3}(?:\.\d{1,2})?$/.test(value) && Math.abs(Number(value)) <= 999.99;
}
