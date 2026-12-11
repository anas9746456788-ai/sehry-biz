import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { rmdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { mapUrl } from "../lib/shop-shared";
import { parseShopInput } from "../lib/shops";
import { readImage, removeImage, saveImage } from "../lib/storage";

const shop = {
  companyId: "9007199254740993", categoryId: "1", nameEn: "Test", nameAr: "اختبار",
  settlementType: "OWN_STORE", status: "ACTIVE", latitude: "24.7136001", longitude: "46.6753001",
};

test("shop input validates location, references, settlement, and decimal precision", () => {
  const parsed = parseShopInput(shop);
  assert.equal(parsed.companyId.toString(), shop.companyId);
  assert.equal(parsed.latitude?.toString(), shop.latitude);
  assert.equal(parsed.longitude?.toString(), shop.longitude);
  for (const patch of [
    { companyId: "0" }, { categoryId: "-1" }, { latitude: "90.0000001" },
    { longitude: "180.0000001" }, { latitude: "1.12345678" }, { longitude: "" },
    { googleMapUrl: "javascript:alert(1)" }, { settlementType: "OTHER" }, { status: "DELETED" },
  ]) assert.throws(() => parseShopInput({ ...shop, ...patch }));
});

test("map links reject unsafe protocols and generate a coordinate link", () => {
  assert.equal(mapUrl("javascript:alert(1)", null, null), null);
  assert.match(mapUrl(null, "24.7136", "46.6753") ?? "", /^https:\/\/www\.google\.com\/maps\/search\//);
  assert.equal(mapUrl(null, "91", "46"), null);
});

test("shop image adapter caps WebP output while preserving size constraints", async () => {
  const folder = `test-${randomUUID()}`;
  const input = await sharp(randomBytes(800 * 600 * 3), { raw: { width: 800, height: 600, channels: 3 } }).png().toBuffer();
  const url = await saveImage(new File([new Uint8Array(input)], "shop.png", { type: "image/png" }), folder, 250 * 1024);
  try {
    const bytes = await readImage(url.slice("/api/uploads/".length).split("/"));
    const metadata = await sharp(bytes).metadata();
    assert.equal(metadata.format, "webp");
    assert.ok(metadata.width && metadata.width <= 800);
    assert.ok(bytes.length <= 250 * 1024);
  } finally {
    await removeImage(url);
    await rmdir(path.join(process.cwd(), "storage", "uploads", folder));
  }
});
