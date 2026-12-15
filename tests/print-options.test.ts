import assert from "node:assert/strict";
import test from "node:test";
import { exportToPdf } from "../lib/exports";
import { payrollPageSlices } from "../lib/payroll-pdf";
import { defaultPrintOrientation, idCardSheetPageRule, labelPageRule, printPageRule, printTimestamp } from "../lib/print";

test("A4 orientation defaults to landscape only for wide reports", () => {
  assert.equal(defaultPrintOrientation(7), "landscape");
  assert.equal(defaultPrintOrientation(6), "portrait");
  assert.equal(defaultPrintOrientation(8), "landscape");
  assert.equal(printPageRule("landscape"), "@page { size: A4 landscape; margin: 12mm; }");
  assert.equal(printPageRule("portrait"), "@page { size: A4 portrait; margin: 12mm; }");
  assert.equal(labelPageRule(), "@page { size: A4 portrait; margin: 0; }");
  assert.equal(idCardSheetPageRule(), "@page employee-id-card-sheet { size: A4 portrait; margin: 0; }");
});

test("print timestamps use the Riyadh calendar date", () => {
  const instant = new Date("2025-01-01T22:30:00Z");
  assert.equal(printTimestamp("en", instant), "2 Jan 2025, 01:30");
  assert.match(printTimestamp("ar", instant), /٢٠٢٥/);
});

test("payroll pagination preserves scale and moves a row that crosses the page boundary", () => {
  assert.deepEqual([...payrollPageSlices(250, 100, [{ top: 85, bottom: 106 }, { top: 177, bottom: 190 }])], [
    { top: 0, height: 85 }, { top: 85, height: 92 }, { top: 177, height: 73 },
  ]);
});

test("a row taller than one page still progresses and exact page fits do not create blank pages", () => {
  assert.deepEqual([...payrollPageSlices(200, 100, [{ top: 0, bottom: 200 }])], [
    { top: 0, height: 100 }, { top: 100, height: 100 },
  ]);
});

test("printing requests options and reports unavailable print controls", () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const target = new EventTarget();
  let hasLayout = true;
  Object.defineProperty(globalThis, "window", { value: target, configurable: true });
  Object.defineProperty(globalThis, "document", {
    value: { querySelector: () => hasLayout ? {} : null }, configurable: true,
  });
  try {
    assert.throws(() => exportToPdf(), /Print options are unavailable/);
    let opened = 0;
    target.addEventListener("shehry:print-options", (event) => { opened++; event.preventDefault(); });
    exportToPdf();
    assert.equal(opened, 1);
    hasLayout = false;
    assert.throws(() => exportToPdf(), /requires a PrintLayout/);
    assert.equal(opened, 1);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
