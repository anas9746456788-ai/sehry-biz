import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { ApiError } from "../lib/api";
import { deleteLookup, lookupError, parseLookupInput } from "../lib/lookups";
import { prisma } from "../lib/prisma";
import { serializeForJson } from "../lib/serialize";

const rate = {
  companyId: "9007199254740993", cardType: "MADA",
  defaultRatePct: "1.125", effectiveFrom: "2024-02-29",
};

test("MDR validation retains precise values, defaults VAT and rejects invalid percentages and dates", () => {
  const input = parseLookupInput("card-mdr-rates", rate);
  assert.equal(input.type, "card-mdr-rates");
  if (input.type !== "card-mdr-rates") throw new Error("Unexpected input type");
  assert.equal(input.data.companyId.toString(), rate.companyId);
  assert.equal(input.data.defaultRatePct.toString(), "1.125");
  assert.equal(input.data.vatPct.toString(), "15");
  assert.equal(serializeForJson(input.data).effectiveFrom, "2024-02-29T00:00:00.000Z");
  for (const patch of [
    { cardType: "INVALID" }, { defaultRatePct: "1.0001" }, { defaultRatePct: "100.001" },
    { vatPct: "15.001" }, { effectiveFrom: "2023-02-29" }, { effectiveFrom: "2024-01-01junk" },
    { companyId: "0" },
  ]) assert.throws(() => parseLookupInput("card-mdr-rates", { ...rate, ...patch }));
});

test("lookup conflicts provide both English and Arabic messages", async () => {
  const response = lookupError(new ApiError(409, "LOOKUP_IN_USE"));
  const body = await response.json();
  assert.equal(response.status, 409);
  assert.equal(body.error, "LOOKUP_IN_USE");
  assert.ok(body.message.en);
  assert.ok(body.message.ar);
});

test("referenced bank deletion is blocked without clearing its partner", { skip: process.env.RUN_DATABASE_TESTS !== "1" }, async () => {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const bank = await prisma.bank.create({ data: { nameEn: `Test ${suffix}`, nameAr: "اختبار" } });
  let partnerId: bigint | undefined;
  try {
    const partner = await prisma.partner.create({
      data: { partnerCode: `T${suffix}`, nameEn: "Test", nameAr: "اختبار", phone: "0000000000", bankId: bank.id },
    });
    partnerId = partner.id;
    await assert.rejects(deleteLookup("banks", bank.id), (error) => error instanceof ApiError && error.code === "LOOKUP_IN_USE");
    assert.equal((await prisma.partner.findUniqueOrThrow({ where: { id: partner.id } })).bankId, bank.id);
  } finally {
    if (partnerId) await prisma.partner.delete({ where: { id: partnerId } });
    await prisma.bank.delete({ where: { id: bank.id } });
    await prisma.$disconnect();
  }
});
