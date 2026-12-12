import assert from "node:assert/strict";
import test from "node:test";
import {
  ID_CARD_HEIGHT_MM,
  ID_CARD_HEIGHT_PX,
  ID_CARD_QR_MM,
  ID_CARD_WIDTH_MM,
  ID_CARD_WIDTH_PX,
  idCardSheetPosition,
  idCardSheets,
  validIdCardTemplate,
} from "../lib/id-cards";

test("CR80 dimensions and A4 eight-card positions match the physical stock", () => {
  assert.equal(ID_CARD_WIDTH_MM, 54);
  assert.equal(ID_CARD_HEIGHT_MM, 85.6);
  assert.deepEqual([ID_CARD_WIDTH_PX, ID_CARD_HEIGHT_PX], [638, 1011]);
  assert.equal(ID_CARD_QR_MM, 17);
  assert.deepEqual(idCardSheetPosition(0), { x: 21, y: 17.1 });
  assert.deepEqual(idCardSheetPosition(7), { x: 78, y: 194.3 });
  assert.throws(() => idCardSheetPosition(8), RangeError);
  const pages = idCardSheets(Array.from({ length: 17 }, (_, index) => index));
  assert.deepEqual(pages.map((page) => page.length), [8, 8, 1]);
});

test("only portrait CR80 templates with text QR payloads are valid", () => {
  const valid = { orientation: "PORTRAIT", widthMm: { equals: (value: number) => value === 54 },
    heightMm: { equals: (value: string) => value === "85.6" }, qrFormat: "TEXT" };
  assert.equal(validIdCardTemplate(valid), true);
  assert.equal(validIdCardTemplate({ ...valid, orientation: "LANDSCAPE" }), false);
  assert.equal(validIdCardTemplate({ ...valid, qrFormat: "URL" }), false);
});
