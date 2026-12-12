import assert from "node:assert/strict";
import test from "node:test";
import { parseId, validPassword } from "../lib/auth";
import { parseUserInput } from "../lib/users";

const user = {
  username: "manager",
  fullName: "Shop Manager",
  password: "A-secure-password",
  role: "SHOP_MANAGER",
  preferredLang: "en",
  isActive: true,
  shopIds: ["1", "2"],
};

test("user input validates and converts shop assignments without losing bigint precision", () => {
  const result = parseUserInput({ ...user, shopIds: ["9007199254740993"] }, true);
  assert.equal(result.shopIds[0].toString(), "9007199254740993");
  assert.equal(parseId("9223372036854775808"), null);
});

test("user input rejects duplicate, malformed and admin shop assignments", () => {
  assert.throws(() => parseUserInput({ ...user, shopIds: ["1", "1"] }, true));
  assert.throws(() => parseUserInput({ ...user, shopIds: ["-1"] }, true));
  assert.throws(() => parseUserInput({ ...user, role: "FULL_ACCESS_ADMIN" }, true));
});

test("password validation rejects short passwords and bcrypt's truncated inputs", () => {
  assert.equal(validPassword("short"), false);
  assert.equal(validPassword("a".repeat(73)), false);
  assert.equal(validPassword("ع".repeat(37)), false);
  assert.equal(validPassword("A-secure-password"), true);
  assert.throws(() => parseUserInput({ ...user, password: "" }, true));
  assert.equal(parseUserInput({ ...user, password: "" }, false).password, undefined);
});

test("new users are active by default while explicit status remains supported", () => {
  const withoutStatus: Record<string, unknown> = { ...user };
  delete withoutStatus.isActive;
  assert.equal(parseUserInput(withoutStatus, true).isActive, true);
  assert.equal(parseUserInput({ ...user, isActive: false }, true).isActive, false);
  assert.throws(() => parseUserInput(withoutStatus, false));
});

test("employee links accept valid IDs only for shop managers", () => {
  assert.equal(parseUserInput({ ...user, employeeId: "9007199254740993" }, true).employeeId, BigInt("9007199254740993"));
  assert.throws(() => parseUserInput({ ...user, employeeId: "-1" }, true));
  assert.throws(() => parseUserInput({ ...user, role: "FULL_ACCESS_ADMIN", shopIds: [], employeeId: "1" }, true));
});
