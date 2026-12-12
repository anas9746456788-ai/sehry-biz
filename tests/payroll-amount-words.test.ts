import assert from "node:assert/strict";
import test from "node:test";
import { payrollAmountInWords } from "../lib/payroll-amount-words";

test("payroll amounts in words preserve riyals and halalas in both languages", () => {
  assert.deepEqual(payrollAmountInWords("7258.33"), {
    en: "Saudi riyals: seven thousand two hundred fifty-eight; halalas: thirty-three",
    ar: "ريال سعودي: سبعة آلاف ومائتان وثمانية وخمسون؛ هللة: ثلاثة وثلاثون",
  });
  assert.deepEqual(payrollAmountInWords("0.00"), { en: "Saudi riyals: zero; halalas: zero", ar: "ريال سعودي: صفر؛ هللة: صفر" });
  assert.deepEqual(payrollAmountInWords("1.2"), payrollAmountInWords("1.20"));
  assert.deepEqual(payrollAmountInWords("1"), payrollAmountInWords("1.00"));
  assert.deepEqual(payrollAmountInWords("2000001.01"), {
    en: "Saudi riyals: two million one; halalas: one",
    ar: "ريال سعودي: مليونان وواحد؛ هللة: واحد",
  });
  assert.match(payrollAmountInWords("9999999999999.99").en, /nine trillion/);
  assert.throws(() => payrollAmountInWords("-1.00"));
  assert.throws(() => payrollAmountInWords("1.234"));
});
