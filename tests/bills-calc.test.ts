import assert from "node:assert/strict";
import test from "node:test";
import { calculateBill } from "../lib/bills-calc";
import { decodeZatcaQr } from "../lib/zatca-qr";
import { parseSupplier } from "../lib/suppliers";

function qr(fields: [number, string][]) {
  return Buffer.concat(fields.map(([tag, value]) => {
    const bytes = Buffer.from(value, "utf8");
    return Buffer.concat([Buffer.from([tag, bytes.length]), bytes]);
  })).toString("base64");
}

test("bill calculation rounds precisely for net, gross and untaxed amounts", () => {
  assert.deepEqual(calculateBill("100", "NET", true), { net: "100.00", tax: "15.00", gross: "115.00" });
  assert.deepEqual(calculateBill("115.00", "GROSS", true), { net: "100.00", tax: "15.00", gross: "115.00" });
  assert.deepEqual(calculateBill("0.03", "NET", true), { net: "0.03", tax: "0.00", gross: "0.03" });
  assert.deepEqual(calculateBill("12.34", "GROSS", false), { net: "12.34", tax: "0.00", gross: "12.34" });
  assert.throws(() => calculateBill("9999999999999.99", "NET", true));
  assert.throws(() => calculateBill("-1", "NET", true));
});

test("decodes UTF-8 ZATCA TLV and rejects malformed fields", () => {
  const fields: [number, string][] = [[1, "متجر"], [2, "310000000000003"], [3, "2026-01-01T10:00:00+03:00"], [4, "115.00"], [5, "15.00"]];
  assert.deepEqual(decodeZatcaQr(qr(fields)), { sellerName: "متجر", vatNumber: "310000000000003", timestamp: "2026-01-01T10:00:00+03:00", total: "115.00", vat: "15.00" });
  assert.throws(() => decodeZatcaQr(qr([...fields, fields[0]])));
  assert.throws(() => decodeZatcaQr(Buffer.from([1, 4, 65]).toString("base64")));
  assert.throws(() => decodeZatcaQr(qr(fields.slice(0, 4))));
  assert.throws(() => decodeZatcaQr(qr([[1, "X"], [2, "310000000000003"], [3, "2026-02-31T10:00:00+03:00"], [4, "115"], [5, "15"]])));
  assert.throws(() => decodeZatcaQr(qr([[1, "X"], [2, "310000000000003"], [3, "2026-01-01T10:00:00+03:00"], [4, "10"], [5, "15"]])));
});

test("supplier input requires a valid unique-format VAT identifier", () => {
  const result = parseSupplier({ nameEn: " Supplier ", vatTrn: "310000000000003" });
  assert.equal(result.nameEn, "Supplier");
  assert.equal(result.status, "ACTIVE");
  assert.throws(() => parseSupplier({ nameEn: "Supplier", vatTrn: "" }));
  assert.throws(() => parseSupplier({ nameEn: "Supplier", vatTrn: "not-a-number" }));
});
