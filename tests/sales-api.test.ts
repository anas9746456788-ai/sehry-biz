import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { hash } from "bcryptjs";
import sharp from "sharp";
import { saudiToday } from "../lib/expiry";
import { prisma } from "../lib/prisma";
import { removeImage } from "../lib/storage";

test("sales isolate shops, calculate, prevent duplicates and protect uploads", { skip: !process.env.SALES_TEST_URL }, async () => {
  const base = process.env.SALES_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`, passwordHash = await hash(password, 10);
  const companyIds: bigint[] = [], shopIds: bigint[] = [], userIds: bigint[] = [], saleIds: bigint[] = [], rateIds: bigint[] = [], uploads: string[] = [];
  let categoryId: bigint | null = null;
  const request = (path: string, method = "GET", cookie = "", payload?: object) => fetch(`${base}${path}`, {
    method, redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}), ...(payload ? { "Content-Type": "application/json" } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  try {
    async function company(slot: number) {
      const existing = await prisma.company.findUnique({ where: { companySlot: slot } });
      if (existing) return existing;
      const created = await prisma.company.create({ data: { companySlot: slot, companyCode: `S${slot}${suffix}`, nameEn: "Test", nameAr: "اختبار",
        vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`, crNumber: `S${slot}${suffix}` } });
      companyIds.push(created.id); return created;
    }
    const c1 = await company(1), c2 = await company(2);
    const controlledRates = companyIds.includes(c1.id);
    if (controlledRates) {
      for (const [cardType, defaultRatePct] of [["MADA", "9.000"], ["MADA", "2.000"], ["VISA", "1.500"]] as const) {
        const rate = await prisma.cardMdrRate.create({ data: { companyId: c1.id, cardType, defaultRatePct, vatPct: "15", effectiveFrom: new Date("0001-01-01T00:00:00.000Z") } });
        rateIds.push(rate.id);
      }
    }
    const category = await prisma.shopCategory.create({ data: { nameEn: `Sales test ${suffix}`, nameAr: "اختبار" } }); categoryId = category.id;
    async function login(roleCode: string) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: { username: `s13-${roleCode}-${suffix}`, fullName: "Sales test", roleId: role.id, passwordHash } });
      userIds.push(user.id);
      const response = await request("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
      return { user, cookie };
    }
    const admin = await login("FULL_ACCESS_ADMIN"), manager = await login("SHOP_MANAGER");
    for (const [index, companyId] of [c1.id, c2.id].entries()) {
      const shop = await prisma.shop.create({ data: { shopCode: `S${index}${suffix}`, companyId, categoryId: category.id,
        nameEn: `Sales test ${suffix}`, nameAr: "اختبار", settlementType: "OWN_STORE" } });
      shopIds.push(shop.id);
    }
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shopIds[0] } });
    const cards = {
      MADA: { amount: controlledRates ? "100" : "0", ratePct: "99.000" }, VISA: { amount: controlledRates ? "50" : "0", ratePct: "99.000" },
      MASTERCARD: { amount: "0", ratePct: "0" }, AMEX: { amount: "0", ratePct: "0" }, OTHER: { amount: "0", ratePct: "0" },
    };
    const input = { shopId: String(shopIds[0]), saleDate: "0001-01-01", cash: "115", cards };
    assert.equal((await request("/api/sales", "POST", manager.cookie, { ...input, shopId: String(shopIds[1]) })).status, 403);
    assert.equal((await request(`/api/sales?shopId=${shopIds[1]}`, "GET", manager.cookie)).status, 403);
    assert.equal((await request(`/api/sales/options?shopId=${shopIds[1]}&saleDate=2026-01-01`, "GET", manager.cookie)).status, 403);
    assert.equal((await request("/sales", "GET", manager.cookie)).status, 307);
    const options = await (await request(`/api/sales/options?shopId=${shopIds[0]}&saleDate=0001-01-01`, "GET", manager.cookie)).json();
    assert.doesNotMatch(JSON.stringify(options), /defaultRatePct|vatPct|ratePct|totalMdr|netSettlement/i);
    if (controlledRates) assert.deepEqual(options.cardTypes, ["MADA", "VISA"]);
    const created = await request("/api/sales", "POST", manager.cookie, input);
    assert.equal(created.status, 201); const sale = await created.json(); saleIds.push(BigInt(sale.id));
    assert.equal(sale.totalGross, controlledRates ? "265" : "115");
    assert.doesNotMatch(JSON.stringify(sale), /ratePct|outputVat|mdr|netSettlement|breakdown|companyId/i);
    const detail = await (await request(`/api/sales/${sale.id}`, "GET", admin.cookie)).json();
    assert.equal(detail.outputVat, controlledRates ? "34.57" : "15");
    if (controlledRates) {
      assert.equal(detail.madaRatePct, "2"); assert.equal(detail.visaRatePct, "1.5");
      assert.equal(detail.totalMdrFee, "2.75"); assert.equal(detail.mdrInputVat, "0.41"); assert.equal(detail.netSettlement, "146.84");
      const bad = await request("/api/sales", "POST", manager.cookie, { ...input, saleDate: "0001-01-02", cards: { AMEX: "1" } });
      assert.equal(bad.status, 400);
    }
    const managerDetail = await (await request(`/api/sales/${sale.id}`, "GET", manager.cookie)).json();
    assert.doesNotMatch(JSON.stringify(managerDetail), /ratePct|outputVat|mdr|netSettlement|breakdown|companyId/i);
    assert.equal((await request("/api/sales", "POST", manager.cookie, input)).status, 409);
    assert.equal((await request(`/api/sales/${sale.id}`, "PATCH", manager.cookie, input)).status, 403);
    assert.equal((await request(`/api/sales/${sale.id}`, "DELETE", manager.cookie)).status, 403);
    assert.equal((await request(`/api/sales/${sale.id}`, "PATCH", admin.cookie, { ...input, cash: "116" })).status, 200);
    assert.equal((await request(`/api/sales/${sale.id}`, "PATCH", admin.cookie, input)).status, 200);
    const unrelated = await request("/api/sales", "POST", admin.cookie, { ...input, shopId: String(shopIds[1]), cards: {} });
    assert.equal(unrelated.status, 201); const other = await unrelated.json(); saleIds.push(BigInt(other.id));
    assert.equal((await request(`/api/sales/${other.id}`, "GET", manager.cookie)).status, 404);
    const visible = await (await request("/api/sales", "GET", manager.cookie)).json();
    assert.equal(visible.summary, null); assert.deepEqual(visible.rows.map((row: { id: string }) => row.id), [sale.id]);
    assert.doesNotMatch(JSON.stringify(visible), /basicSalary|housingAllowance|transportAllowance|otherAllowances|gosiApplicable|grossSalary|ratePct|outputVat|mdr|netSettlement|breakdown|companyId/i);
    const forbiddenForm = new FormData(); forbiddenForm.set("saleId", other.id);
    forbiddenForm.set("file", new Blob([new Uint8Array(Buffer.from("%PDF-1.4\n%%EOF\n"))], { type: "application/pdf" }), "test.pdf");
    assert.equal((await fetch(`${base}/api/sales/upload-zreport`, { method: "POST", headers: { Cookie: manager.cookie }, body: forbiddenForm })).status, 403);
    for (const [type, content] of [
      ["image/png", await sharp({ create: { width: 20, height: 20, channels: 3, background: "#abcdef" } }).png().toBuffer()],
      ["application/pdf", Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n")],
    ] as const) {
      const form = new FormData(); form.set("saleId", sale.id); form.set("file", new Blob([new Uint8Array(content)], { type }), type === "application/pdf" ? "test.pdf" : "test.png");
      const response = await fetch(`${base}/api/sales/upload-zreport`, { method: "POST", headers: { Cookie: manager.cookie }, body: form });
      assert.equal(response.status, 200); const updated = await response.json(); uploads.push(updated.zReportPdfUrl);
      assert.doesNotMatch(JSON.stringify(updated), /ratePct|outputVat|mdr|netSettlement|breakdown|companyId/i);
      const download = await request(updated.zReportPdfUrl, "GET", manager.cookie);
      assert.equal(download.status, 200); assert.equal(download.headers.get("content-type"), type === "application/pdf" ? type : "image/webp");
    }
    assert.equal((await request(uploads[0], "GET", manager.cookie)).status, 404);
    await prisma.userShopAssignment.delete({ where: { userId_shopId: { userId: manager.user.id, shopId: shopIds[0] } } });
    assert.equal((await request(uploads[1], "GET", manager.cookie)).status, 404);
    assert.deepEqual((await (await request("/api/sales", "GET", manager.cookie)).json()).rows, []);
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shopIds[0] } });
    const lock = await request(`/api/sales/${sale.id}`, "PATCH", admin.cookie, { action: "LOCK" });
    assert.equal(lock.status, 200);
    assert.equal((await request(`/api/sales/${sale.id}`, "PATCH", admin.cookie, input)).status, 409);
    assert.equal((await request(`/api/sales/${sale.id}`, "DELETE", admin.cookie)).status, 409);
    const today = saudiToday().toISOString().slice(0, 10);
    const zeroCards = Object.fromEntries(Object.keys(cards).map((type) => [type, { amount: "0", ratePct: "0" }]));
    const todaySale = await request("/api/sales", "POST", manager.cookie, { ...input, saleDate: today, cash: "123.45", cards: zeroCards });
    assert.equal(todaySale.status, 201); saleIds.push(BigInt((await todaySale.json()).id));
    for (const scope of ["all", "slot1", "slot2"]) {
      const dashboard = await (await request(`/api/dashboard/admin?scope=${scope}`, "GET", admin.cookie)).json();
      const date = saudiToday(), tomorrow = new Date(date.getTime() + 86400000);
      const sum = await prisma.dailyPosSale.aggregate({ where: { saleDate: { gte: date, lt: tomorrow },
        ...(scope === "all" ? {} : { company: { companySlot: scope === "slot1" ? 1 : 2 } }) }, _sum: { totalGross: true } });
      assert.equal(dashboard.totals.today.sales, (sum._sum.totalGross ?? new Prisma.Decimal(0)).toFixed(2));
      const month = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
      const nextMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
      const monthSum = await prisma.dailyPosSale.aggregate({ where: { saleDate: { gte: month, lt: nextMonth },
        ...(scope === "all" ? {} : { company: { companySlot: scope === "slot1" ? 1 : 2 } }) }, _sum: { totalGross: true } });
      assert.equal(dashboard.totals.month.sales, (monthSum._sum.totalGross ?? new Prisma.Decimal(0)).toFixed(2));
    }
    assert.ok(await prisma.auditLog.count({ where: { tableName: "daily_pos_sales", recordId: { in: saleIds }, userId: { in: userIds } } }) >= 5);
  } finally {
    if (userIds.length) await prisma.auditLog.deleteMany({ where: { tableName: "daily_pos_sales", recordId: { in: saleIds }, userId: { in: userIds } } });
    if (saleIds.length) await prisma.dailyPosSale.deleteMany({ where: { id: { in: saleIds } } });
    for (const url of uploads) await removeImage(url);
    if (userIds.length) await prisma.userShopAssignment.deleteMany({ where: { userId: { in: userIds } } });
    if (shopIds.length) await prisma.shop.deleteMany({ where: { id: { in: shopIds } } });
    if (rateIds.length) await prisma.cardMdrRate.deleteMany({ where: { id: { in: rateIds } } });
    if (categoryId) await prisma.shopCategory.delete({ where: { id: categoryId } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (companyIds.length) await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
    await prisma.$disconnect();
  }
});
