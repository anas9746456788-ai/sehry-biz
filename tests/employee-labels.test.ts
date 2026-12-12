import assert from "node:assert/strict";
import test from "node:test";
import { labelFontFit, labelPages, validLabelOffset } from "../lib/employee-labels";

test("labels use physical positions and flow across 33-slot sheets", () => {
  const items = Array.from({ length: 35 }, (_, index) => index + 1);
  const pages = labelPages(items, 33);
  assert.equal(pages.length, 3);
  assert.equal(pages[0].length, 33);
  assert.ok(pages[0].slice(0, 32).every((item) => item === null));
  assert.equal(pages[0][32], 1);
  assert.equal(pages[1][0], 2);
  assert.equal(pages[1][32], 34);
  assert.equal(pages[2][0], 35);
  assert.equal(labelPages([], 1).length, 0);
  assert.throws(() => labelPages(items, 0));
  assert.throws(() => labelPages(items, 34));
});

test("long lines shrink to fit and calibration rejects invalid precision", () => {
  assert.deepEqual(labelFontFit(100, 200), { fontSize: 14, scale: 1 });
  assert.deepEqual(labelFontFit(400, 200), { fontSize: 7, scale: 1 });
  assert.deepEqual(labelFontFit(1400, 200), { fontSize: 5, scale: 0.4 });
  assert.equal(validLabelOffset("-8.80"), true);
  assert.equal(validLabelOffset("999.99"), true);
  assert.equal(validLabelOffset("1000"), false);
  assert.equal(validLabelOffset("1.234"), false);
  assert.equal(validLabelOffset(""), false);
});
