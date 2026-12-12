export function digitsOnly(value: string, maxLength: number): string {
  return value.replace(/[^0-9]/g, "").slice(0, maxLength);
}

export function isSaudiMobile(value: string): boolean {
  return /^[0-9]{10}$/.test(value);
}

export function isOptionalDigits(value: string | null, maxLength: number): boolean {
  return value === null || (new RegExp(`^[0-9]{1,${maxLength}}$`)).test(value);
}

export function insertDigits(value: string, pasted: string, start: number, end: number, maxLength: number): string {
  return digitsOnly(value.slice(0, start) + pasted + value.slice(end), maxLength);
}

export function pasteDigits(event: ClipboardEvent<HTMLInputElement>, maxLength: number, setValue: (value: string) => void): void {
  event.preventDefault();
  const input = event.currentTarget, start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start;
  setValue(insertDigits(input.value, event.clipboardData.getData("text"), start, end, maxLength));
}
import type { ClipboardEvent } from "react";

