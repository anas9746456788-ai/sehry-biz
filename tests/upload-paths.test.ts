import assert from "node:assert/strict";
import { rmdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { ApiError } from "../lib/api";
import type { SessionUser } from "../lib/auth";
import { readImage, removeImage, saveCreditInvoiceAttachment, saveImage, savePartyPaymentReceipt } from "../lib/storage";
import {
  assertDownloadCompanyScope, companyScopedFolder, isValidUploadSegments, parseDownloadPath, validateAttachmentUrl,
} from "../lib/upload-paths";

const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
const pay = (company: string | number, file = `${uuid}.webp`) => `/api/uploads/party-payments/c-${company}/${file}`;
const inv = (company: string | number) => `/api/uploads/credit-invoices/c-${company}/${uuid}.webp`;
const fails = (status: number, fn: () => unknown) => assert.throws(fn, (error) => error instanceof ApiError && error.status === status);
const user = (over: Partial<SessionUser>): SessionUser => ({ id: "1", username: "u", fullName: "U", role: "FULL_ACCESS_ADMIN",
  preferredLang: "en", companyScopeId: null, companyScopeSlot: null, ...over });
const C7 = BigInt(7);

test("company-scoped attachment paths are generated and validated per category", () => {
  assert.equal(companyScopedFolder("party-payments", C7), "party-payments/c-7");
  assert.equal(companyScopedFolder("credit-invoices", C7), "credit-invoices/c-7");
  fails(400, () => companyScopedFolder("party-payments", BigInt(0)));
  assert.equal(isValidUploadSegments(["party-payments", "c-7", `${uuid}.webp`]), true);
  // Scoped folders require the company segment; PDFs are not allowed there.
  assert.equal(isValidUploadSegments(["party-payments", `${uuid}.webp`]), false);
  assert.equal(isValidUploadSegments(["credit-invoices", "c-07", `${uuid}.webp`]), false);
  assert.equal(isValidUploadSegments(["credit-invoices", "c-7", `${uuid}.pdf`]), false);
  assert.equal(isValidUploadSegments(["bills", "c-7", `${uuid}.webp`]), false);
  assert.equal(isValidUploadSegments(["bills", `${uuid}.pdf`]), true);
  assert.equal(validateAttachmentUrl(pay(7), "party-payments", C7), pay(7));
  assert.equal(validateAttachmentUrl(inv(7), "credit-invoices", C7), inv(7));
  for (const empty of [undefined, null, ""]) assert.equal(validateAttachmentUrl(empty, "party-payments", C7), null);
});

test("attachment create/update rejects cross-company, wrong-category, external, legacy and traversal paths", () => {
  fails(403, () => validateAttachmentUrl(pay(8), "party-payments", C7));
  fails(403, () => validateAttachmentUrl(inv(8), "credit-invoices", C7));
  for (const value of [
    inv(7), `/api/uploads/bills/${uuid}.webp`, `/api/uploads/party/${uuid}.webp`,
    "https://evil.example/x.webp", `//evil.example/api/uploads/party-payments/c-7/${uuid}.webp`,
    `/api/uploads/party-payments/c-7/../c-8/${uuid}.webp`, `/api/uploads/party-payments/c-7/..%2f${uuid}.webp`,
    `/api/uploads/party-payments/c-7/${uuid}.webp?x=1`, `/api/uploads/party-payments/c-7\\${uuid}.webp`, 42, {},
  ]) fails(400, () => validateAttachmentUrl(value, "party-payments", C7));
  // An existing record may keep its own unchanged legacy path, but cannot swap to another legacy one.
  const legacy = `/api/uploads/party/${uuid}.webp`;
  assert.equal(validateAttachmentUrl(legacy, "party-payments", C7, legacy), legacy);
  fails(400, () => validateAttachmentUrl(`/api/uploads/party/1f8fad5b-d9cb-469f-a165-70867728950e.webp`, "party-payments", C7, legacy));
  fails(403, () => validateAttachmentUrl(pay(8), "party-payments", C7, legacy));
});

test("download allowlist fails closed for unknown folders and malformed paths", () => {
  for (const parts of [
    ["tests", `${uuid}.webp`], ["unknown", `${uuid}.webp`], ["..", `${uuid}.webp`], ["party-payments", `${uuid}.webp`],
    ["credit-invoices", "c-x", `${uuid}.webp`], ["employees", `${uuid}.pdf`], ["shops", "nested", `${uuid}.webp`], [],
  ]) assert.equal(parseDownloadPath(parts), null, parts.join("/"));
  assert.deepEqual(parseDownloadPath(["party-payments", "c-7", `${uuid}.webp`]),
    { folder: "party-payments", companyId: C7, url: pay(7) });
  assert.deepEqual(parseDownloadPath(["party", `${uuid}.webp`]), { folder: "party", companyId: null, url: `/api/uploads/party/${uuid}.webp` });
  assert.equal(parseDownloadPath(["company-logos", `${uuid}.webp`])?.folder, "company-logos");
});

test("company-scoped downloads deny cross-company callers before record lookup", () => {
  const target = parseDownloadPath(["credit-invoices", "c-7", `${uuid}.webp`])!;
  assert.doesNotThrow(() => assertDownloadCompanyScope(user({}), target));
  assert.doesNotThrow(() => assertDownloadCompanyScope(user({ role: "ACCOUNTANT" }), target));
  assert.doesNotThrow(() => assertDownloadCompanyScope(user({ role: "ACCOUNTANT", companyScopeId: "7", companyScopeSlot: 1 }), target));
  fails(403, () => assertDownloadCompanyScope(user({ role: "ACCOUNTANT", companyScopeId: "8", companyScopeSlot: 2 }), target));
  fails(403, () => assertDownloadCompanyScope(user({ role: "SHOP_MANAGER" }), target));
});

test("A/P and A/R uploads are stored under the owning company folder with real-path containment", async () => {
  const companyId = BigInt("9223372036854775807");
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).png().toBuffer();
  const file = () => new File([new Uint8Array(png)], "r.png", { type: "image/png" });
  const urls = [await savePartyPaymentReceipt(file(), companyId), await saveCreditInvoiceAttachment(file(), companyId)];
  try {
    assert.match(urls[0], new RegExp(`^/api/uploads/party-payments/c-${companyId}/[0-9a-f-]{36}\\.webp$`));
    assert.match(urls[1], new RegExp(`^/api/uploads/credit-invoices/c-${companyId}/[0-9a-f-]{36}\\.webp$`));
    assert.equal(validateAttachmentUrl(urls[0], "party-payments", companyId), urls[0]);
    for (const url of urls) assert.ok((await readImage(url.slice("/api/uploads/".length).split("/"))).length > 0);
    // Scoped folders cannot be written without the company segment.
    await assert.rejects(saveImage(file(), "party-payments"), (error) => error instanceof ApiError && error.status === 400);
  } finally {
    for (const url of urls) await removeImage(url);
    for (const folder of ["party-payments", "credit-invoices"]) {
      const dir = path.join(process.cwd(), "storage", "uploads", folder);
      await rmdir(path.join(dir, `c-${companyId}`)).catch(() => undefined);
      await rmdir(dir).catch(() => undefined); // only succeeds when empty
    }
  }
});
