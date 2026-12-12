import assert from "node:assert/strict";
import test from "node:test";
import { profileFields, profileSections, profileSelection } from "../lib/employee-profile";

test("profile defaults include core details and omit document scans", () => {
  const selection = profileSelection("default", true);
  for (const field of profileFields) assert.equal(selection[field.key], true);
  assert.equal(selection.images, false);
  assert.equal(selection.salary, true);
  assert.equal(selection.external, true);
});

test("basic and select-all presets preserve the external employee rule", () => {
  const basic = profileSelection("basic", false);
  for (const field of profileFields) assert.equal(basic[field.key], true);
  assert.equal(basic.header, true);
  assert.equal(basic.signatures, true);
  assert.equal(basic.salary, false);
  assert.equal(basic.images, false);
  const all = profileSelection("all", false);
  for (const section of profileSections) assert.equal(all[section.key], section.key !== "external");
  assert.equal(profileSelection("all", true).external, true);
});
