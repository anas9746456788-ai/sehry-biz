import assert from "node:assert/strict";
import test from "node:test";
import { calculateExpense } from "../lib/expenses-calc";

test("expense VAT calculations support net, gross and non-taxable amounts", () => {
  assert.deepEqual(calculateExpense("100", "NET", true), { net: "100.00", tax: "15.00", gross: "115.00" });
  assert.deepEqual(calculateExpense("115", "GROSS", true), { net: "100.00", tax: "15.00", gross: "115.00" });
  assert.deepEqual(calculateExpense("100.01", "NET", false), { net: "100.01", tax: "0.00", gross: "100.01" });
  assert.deepEqual(calculateExpense("0.03", "NET", true), { net: "0.03", tax: "0.00", gross: "0.03" });
  assert.throws(() => calculateExpense("-1", "NET", true));
  assert.throws(() => calculateExpense("9999999999999.99", "NET", true));
});
