import assert from "node:assert/strict";
import test from "node:test";
import { emptyPassportAddress, formatPassportAddress, parsePassportAddress, serializePassportAddress } from "../lib/passport-address";

test("structured passport addresses round-trip including legacy text", () => {
  const address = { ...emptyPassportAddress(), house: "Flat 12", street: "الشارع الرئيسي", city: "City",
    district: "District", state: "Province", country: "India", emergencyName: "Contact", emergencyPhone: "+911234",
    legacy: "Previous address\nLine two" };
  const encoded = serializePassportAddress(address);
  assert.deepEqual(parsePassportAddress(encoded), address);
  assert.equal(formatPassportAddress(address, "123456"), "Previous address\nLine two\nFlat 12\nالشارع الرئيسي\nCity\nDistrict\nProvince\nIndia\nContact\n+911234\n123456");
});

test("plain text and malformed encoded text are preserved", () => {
  for (const value of ["A legacy address\nSecond line", "SHEHRY_PASSPORT_ADDRESS_V1:{bad json"]) {
    const parsed = parsePassportAddress(value);
    assert.equal(parsed.legacy, value);
    assert.equal(serializePassportAddress(parsed), value);
  }
  assert.deepEqual(parsePassportAddress(null), emptyPassportAddress());
});
