import assert from "node:assert/strict";
import test from "node:test";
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
  assert.deepEqual(plateFromValues("1234 ABD", "١٢٣٤ أبد"), {
    digits: "1234", englishLetters: "ABD", arabicLetters: "أبد",
  });
});

test("invalid letters and malformed values are rejected", () => {
  for (const invalid of ["C", "F", "I", "M", "O", "P", "Q", "W", "Y", "ج"])
    assert.equal(normalizeSaudiPlateLetter(invalid), null);
  assert.equal(formatSaudiPlate("1234", "ABC"), null);
  assert.equal(parseSaudiPlate("DEMO 7100"), null);
  assert.equal(plateFromValues("DEMO 7100", "تجريبي 7100"), null);
});
