import assert from "node:assert/strict";
import test from "node:test";
import { validSaudiIban } from "../lib/payroll-wps";

test("Saudi IBAN validation checks the country, length and checksum", () => {
  assert.equal(validSaudiIban("SA0380000000608010167519"), true);
  assert.equal(validSaudiIban("SA0380000000608010167518"), false);
  assert.equal(validSaudiIban("GB82WEST12345698765432"), false);
  assert.equal(validSaudiIban("SA038000000060801016751"), false);
});
