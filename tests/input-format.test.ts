import assert from "node:assert/strict";
import test from "node:test";
import { digitsOnly, insertDigits, isOptionalDigits, isSaudiMobile } from "../lib/input-format";

test("numeric inputs strip mixed pasted text before applying length limits", () => {
  assert.equal(insertDigits("", "05a0123456789", 0, 0, 10), "0501234567");
  assert.equal(insertDigits("0501234567", "99-8", 3, 6, 10), "0509984567");
  assert.equal(digitsOnly("+91 123-456", 15), "91123456");
});

test("phone and optional digit validation enforce their bounds", () => {
  assert.equal(isSaudiMobile("0501234567"), true);
  for (const value of ["050123456", "05012345678", "05012345a7"]) assert.equal(isSaudiMobile(value), false);
  assert.equal(isOptionalDigits("123456789012345", 15), true);
  assert.equal(isOptionalDigits("1234567890123456", 15), false);
  assert.equal(isOptionalDigits("+123", 15), false);
});
