import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SaudiPlateInput } from "../components/saudi-license-plate";
import {
  SAUDI_PLATE_LETTERS,
  formatSaudiPlate,
  formatSaudiPlateStorage,
  normalizePlateDigits,
  normalizeSaudiPlateLetter,
  parseSaudiPlate,
  plateFromValues,
  toArabicDigits,
} from "../lib/saudi-plate";

test("all 17 Saudi Moroor letters map in both directions", () => {
  assert.equal(SAUDI_PLATE_LETTERS.length, 17);
  for (const [english, arabic] of SAUDI_PLATE_LETTERS) {
    assert.equal(normalizeSaudiPlateLetter(english), english);
    assert.equal(normalizeSaudiPlateLetter(english.toLowerCase()), english);
    assert.equal(normalizeSaudiPlateLetter(arabic), english);
  }
});

test("Arabic-Indic digits normalize to ASCII and back", () => {
  assert.equal(normalizePlateDigits("١٢٣٤"), "1234");
  assert.equal(normalizePlateDigits("١٢a٣-٤"), "1234");
  assert.equal(normalizePlateDigits("12345"), "1234");
  assert.equal(toArabicDigits("1234"), "١٢٣٤");
});

test("Saudi plate formatter creates English and Arabic counterparts", () => {
  assert.deepEqual(formatSaudiPlate("1234", "A B D"), {
    digits: "1234", englishLetters: "ABD", arabicLetters: "أبد",
  });
  assert.deepEqual(formatSaudiPlate("٥٤٣٢", "ح ر س"), {
    digits: "5432", englishLetters: "JRS", arabicLetters: "حرس",
  });
});

test("storage format remains 1234 ABC compatibility format", () => {
  assert.deepEqual(formatSaudiPlateStorage("1234", "ABD"), {
    english: "1234 ABD",
    arabic: "١٢٣٤ أبد",
  });
});

test("English and Arabic legacy values parse into one normalized plate", () => {
  assert.deepEqual(parseSaudiPlate("1234 ABD"), {
    digits: "1234", englishLetters: "ABD", arabicLetters: "أبد",
  });
  assert.deepEqual(parseSaudiPlate("١٢٣٤ أبد"), {
    digits: "1234", englishLetters: "ABD", arabicLetters: "أبد",
  });
  assert.deepEqual(parseSaudiPlate("١٢٣٤ هـبد"), {
    digits: "1234", englishLetters: "HBD", arabicLetters: "هـبد",
  });
  assert.deepEqual(plateFromValues("1234 ABD", "١٢٣٤ أبد"), {
    digits: "1234", englishLetters: "ABD", arabicLetters: "أبد",
  });
});

test("invalid letters and malformed values are rejected", () => {
  for (const invalid of ["C", "F", "I", "M", "O", "P", "Q", "W", "Y", "ج"])
    assert.equal(normalizeSaudiPlateLetter(invalid), null);
  assert.equal(formatSaudiPlate("1234", "ABC"), null);
  assert.equal(formatSaudiPlate("1234", "ABCD"), null);
  assert.deepEqual(formatSaudiPlate("1234", "هـبد"), { digits: "1234", englishLetters: "HBD", arabicLetters: "هـبد" });
  assert.equal(parseSaudiPlate("DEMO 7100"), null);
  assert.equal(plateFromValues("DEMO 7100", "تجريبي 7100"), null);
});

test("legacy plates remain visible and editable without required replacement fields", () => {
  const legacy = renderToStaticMarkup(createElement(SaudiPlateInput, { valueEn: "DEMO 7100", valueAr: "تجريبي 7100", ar: false,
    preserveLegacy: true, onChange: () => undefined }));
  assert.match(legacy, /DEMO 7100/);
  assert.match(legacy, /Replace plate/);
  assert.doesNotMatch(legacy, /<input/);
  const create = renderToStaticMarkup(createElement(SaudiPlateInput, { valueEn: "", valueAr: "", ar: false, onChange: () => undefined }));
  assert.equal((create.match(/required=""/g) ?? []).length, 4);
});
