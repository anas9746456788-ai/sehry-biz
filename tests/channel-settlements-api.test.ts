import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";

test("channel and settlement APIs enforce admin access, legacy compatibility and latest five manager submissions", {
  skip: !process.env.CHANNEL_SETTLEMENT_TEST_URL,
}, async () => {
  const base = process.env.CHANNEL_SETTLEMENT_TEST_URL!, suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Channel-${suffix}!`, passwordHash = await hash(password, 10);
  const users: bigint[] = [], shops: bigint[] = [], sales: bigint[] = [], channels: bigint[] = [];
  const request = (path: string, method = "GET", cookie = "", payload?: object) => fetch(`${base}${path}`, {
    method, redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}), ...(payload ? { "Content-Type": "application/json" } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  try {
    const company = await prisma.company.findFirstOrThrow(), category = await prisma.shopCategory.findFirstOrThrow();
    async function login(roleCode: string) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: { username: `channel-${roleCode}-${suffix}`, fullName: "Channel API test", roleId: role.id, passwordHash } });
      users.push(user.id);
      const response = await request("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
      return { user, cookie };
    }
    const admin = await login("FULL_ACCESS_ADMIN"), manager = await login("SHOP_MANAGER");
    for (const index of [0, 1]) {
      const shop = await prisma.shop.create({ data: { shopCode: `CA${index}-${suffix}`, companyId: company.id, categoryId: category.id,
        nameEn: "Channel API test", nameAr: "اختبار", settlementType: "OWN_STORE" } });
      shops.push(shop.id);
    }
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shops[0] } });
    const input = { companyId: String(company.id), nameEn: `Test app ${suffix}`, nameAr: "تطبيق اختبار",
      channelType: "DELIVERY_APP", commissionPercent: "22", settlementDays: 7, isActive: true };
    assert.equal((await request("/api/sales-channels")).status, 401);
    assert.equal((await request("/api/settlements")).status, 401);
    for (const [path, method] of [["/api/sales-channels", "GET"], ["/api/sales-channels", "POST"],
      ["/api/sales-channels/1", "PATCH"], ["/api/settlements", "GET"], ["/api/settlements", "POST"]] as const) {
      assert.equal((await request(path, method, manager.cookie, method === "GET" ? undefined : input)).status, 403);
    }
    assert.equal((await request("/api/uploads/settlements/00000000-0000-4000-8000-000000000000.webp", "GET", manager.cookie)).status, 403);
    assert.equal((await request("/settlements", "GET", manager.cookie)).status, 307);
    const created = await request("/api/sales-channels", "POST", admin.cookie, input);
    assert.equal(created.status, 201);
    const channel = await created.json() as { id: string }; channels.push(BigInt(channel.id));
    assert.equal((await request("/api/sales-channels", "POST", admin.cookie, input)).status, 409);
    const options = await (await request(`/api/sales/options?shopId=${shops[0]}&saleDate=2026-12-12`, "GET", manager.cookie)).json();
    assert.ok(options.channels.some((c: { id: string; commissionPercent: string }) => c.id === channel.id && c.commissionPercent === "22"));
    assert.doesNotMatch(JSON.stringify(options), /ratePct|salary|netSettlement|mdr/i);
    const legacy = { shopId: String(shops[0]), saleDate: "2026-12-01", cash: "115", cards: {} };
    const response = await request("/api/sales", "POST", manager.cookie, legacy);
    assert.equal(response.status, 201);
    const legacyRow = await response.json(); sales.push(BigInt(legacyRow.id));
    assert.equal(legacyRow.totalGross, "115"); assert.equal(legacyRow.channels, undefined);
    const adminLegacy = await (await request(`/api/sales/${legacyRow.id}`, "GET", admin.cookie)).json();
    assert.equal(adminLegacy.outputVat, "15"); assert.equal(adminLegacy.netSettlement, "0");
    assert.equal(adminLegacy.channelGross, "0"); assert.deepEqual(adminLegacy.channelBreakdowns, []);
    for (const day of [2, 3, 4, 5, 6, 7]) {
      const saleResponse = await request("/api/sales", "POST", manager.cookie, { ...legacy, saleDate: `2026-12-0${day}`,
        channels: [{ channelId: channel.id, amount: "100", commissionPct: "0" }] });
      assert.equal(saleResponse.status, 201);
      const row = await saleResponse.json(); sales.push(BigInt(row.id)); assert.equal(row.totalGross, "215");
      const adminRow = await (await request(`/api/sales/${row.id}`, "GET", admin.cookie)).json();
      assert.equal(adminRow.channelCommission, "22"); assert.equal(adminRow.channelBreakdowns[0].netReceivable, "78");
      assert.equal(adminRow.channelBreakdowns[0].commissionRateSnapshot, "22");
    }
    const listing = await (await request("/api/sales", "GET", manager.cookie)).json();
    assert.equal(listing.rows.length, 5); assert.deepEqual(listing.rows.map((r: { id: string }) => r.id), sales.slice(-5).reverse().map(String));
    assert.equal(listing.summary, null); assert.doesNotMatch(JSON.stringify(listing), /outputVat|mdr|netSettlement|companyId|settledAmount/i);
    assert.equal((await request(`/api/sales?shopId=${shops[1]}`, "GET", manager.cookie)).status, 403);
    assert.equal((await request("/api/sales", "POST", manager.cookie, { ...legacy, shopId: String(shops[1]) })).status, 403);
    assert.equal((await request(`/api/sales-channels/${channel.id}`, "PATCH", admin.cookie, { ...input, channelType: "OWN_COD" })).status, 409);
    assert.equal((await request(`/api/sales-channels/${channel.id}`, "PATCH", admin.cookie, { ...input, isActive: false })).status, 200);
    const inactive = await request("/api/sales", "POST", manager.cookie, { ...legacy, saleDate: "2026-12-08", channels: [{ channelId: channel.id, amount: "1" }] });
    assert.equal(inactive.status, 400);
    const pendingSale = await prisma.dailySaleChannelBreakdown.findFirstOrThrow({ where: { dailySaleId: sales[1] } });
    const unverified = await request("/api/settlements", "POST", admin.cookie, { companyId: String(company.id), shopId: String(shops[0]), channelId: channel.id,
      settlementType: "DELIVERY_APP_PAYOUT", settlementDate: "2026-12-12", paymentDestination: "BANK", allocations: [{ breakdownId: String(pendingSale.id), amount: "1" }] });
    assert.equal(unverified.status, 409);
    const queue = await request(`/api/settlements?companyId=${company.id}`, "GET", admin.cookie);
    assert.equal(queue.status, 200); assert.ok(Array.isArray((await queue.json()).queue));
  } finally {
    await prisma.auditLog.deleteMany({ where: { userId: { in: users }, tableName: { in: ["daily_pos_sales", "sales_channels"] } } });
    await prisma.dailyPosSale.deleteMany({ where: { id: { in: sales } } });
    await prisma.salesChannel.deleteMany({ where: { id: { in: channels } } });
    await prisma.userShopAssignment.deleteMany({ where: { userId: { in: users } } });
    await prisma.shop.deleteMany({ where: { id: { in: shops } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  }
});
