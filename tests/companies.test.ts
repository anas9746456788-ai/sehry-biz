import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rmdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { parseCompanyInput } from "../lib/companies";
import { MAX_IMAGE_BYTES, readImage, removeImage, saveImage } from "../lib/storage";

const company = {
  companySlot: 1, companyCode: "TEST", nameEn: "Test", nameAr: "اختبار",
  vatTrn: "300000000000003", crNumber: "12345", status: "ACTIVE",
};

test("company input accepts only the two VAT slots and a 15-digit VAT number", () => {
  assert.equal(parseCompanyInput(company).companySlot, 1);
  assert.equal(parseCompanyInput({ ...company, companySlot: 2 }).companySlot, 2);
  assert.throws(() => parseCompanyInput({ ...company, companySlot: 3 }));
  assert.throws(() => parseCompanyInput({ ...company, vatTrn: "12345678901234X" }));
  assert.throws(() => parseCompanyInput({ ...company, vatTrn: "12345678901234" }));
});

test("image storage rejects path traversal, invalid images, and oversized uploads", async () => {
  await assert.rejects(readImage(["..", "secret.webp"]));
  await assert.rejects(readImage(["company-logos", "..\\secret.webp"]));
  await assert.rejects(saveImage(new File(["not an image"], "fake.png", { type: "image/png" }), "tests"));
  await assert.rejects(saveImage(new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], "huge.png", { type: "image/png" }), "tests"));
});

test("image storage validates and resizes image content to WebP", async () => {
  const image = await sharp({ create: { width: 1200, height: 900, channels: 3, background: "#123456" } }).png().toBuffer();
  const folder = `test-${randomUUID()}`;
  const url = await saveImage(new File([new Uint8Array(image)], "logo.png", { type: "image/png" }), folder);
  try {
    const bytes = await readImage(url.slice("/api/uploads/".length).split("/"));
    const metadata = await sharp(bytes).metadata();
    assert.equal(metadata.format, "webp");
    assert.equal(metadata.width, 800);
    assert.equal(metadata.height, 600);
    await assert.rejects(saveImage(new File([new Uint8Array(image)], "fake.jpg", { type: "image/jpeg" }), "tests"));
  } finally {
    await removeImage(url);
    await rmdir(path.join(process.cwd(), "storage", "uploads", folder));
  }
});
