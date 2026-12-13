import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import sharp from "sharp";
import { prisma } from "../lib/prisma";
import { removeImage } from "../lib/storage";

test("cash deposit and variance APIs enforce admin-only review, own-shop scope, latest five and legacy compatibility", {
  skip: !process.env.CASH_CONTROL_TEST_URL,
}, async () => {
  const base = process.env.CASH_CONTROL_TEST_URL!, suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Cash-${suffix}!`, passwordHash = await hash(password, 10);
  const users: bigint[] = [], shops: bigint[] = [], sales: bigint[] = [], deposits: bigint[] = [], slips: string[] = [];
  const request = (path: string, method = "GET", cookie = "", payload?: object | FormData) => fetch(`${base}${path}`, {
    method, redirect: "manual",
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(payload && !(payload instanceof FormData) ? { "Content-Type": "application/json" } : {}), Origin: base },
    body: payload instanceof FormData ? payload : payload ? JSON.stringify(payload) : undefined,
  });
  try {
    const company = await prisma.company.findFirstOrThrow(), category = await prisma.shopCategory.findFirstOrThrow();
    async function login(roleCode: string, name: string) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: { username: `cash-${name}-${suffix}`, fullName: "Cash API test", roleId: role.id, passwordHash } });
      users.push(user.id);
      const response = await request("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
      return { user, cookie };
    }
    const admin = await login("FULL_ACCESS_ADMIN", "admin"), manager = await login("SHOP_MANAGER", "m1"), other = await login("SHOP_MANAGER", "m2");
    for (const index of [0, 1]) {
      const shop = await prisma.shop.create({ data: { shopCode: `CD${index}-${suffix}`, companyId: company.id, categoryId: category.id,
        nameEn: "Cash API test", nameAr: "اختبار", settlementType: "OWN_STORE" } });
      shops.push(shop.id);
    }
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shops[0] } });
    await prisma.userShopAssignment.create({ data: { userId: other.user.id, shopId: shops[1] } });

    assert.equal((await request("/api/cash-deposits")).status, 401);
    assert.equal((await request("/cash-control", "GET", manager.cookie)).status, 307);
    const deposit = { shopId: String(shops[0]), depositDate: "2026-12-12", amount: "250", bankNameOrAccount: "Test bank", referenceNo: "REF-1" };
    assert.equal((await request("/api/cash-deposits", "POST", manager.cookie, { ...deposit, shopId: String(shops[1]) })).status, 403);
    assert.equal((await request("/api/cash-deposits", "POST", manager.cookie, { ...deposit, verifyNow: true })).status, 403);
    const invalid = await request("/api/cash-deposits", "POST", manager.cookie, { ...deposit, amount: "0" });
    assert.equal(invalid.status, 400); assert.equal((await invalid.json()).error, "INVALID_DEPOSIT_AMOUNT");

    const form = new FormData();
    form.set("payload", JSON.stringify(deposit));
    const image = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 20, b: 60 } } }).png().toBuffer();
    form.set("file", new File([new Uint8Array(image)], "slip.png", { type: "image/png" }));
    const withSlip = await request("/api/cash-deposits", "POST", manager.cookie, form);
    assert.equal(withSlip.status, 201);
    const first = await withSlip.json(); deposits.push(BigInt(first.id)); slips.push(first.slipImageUrl);
    assert.equal(first.status, "SUBMITTED"); assert.match(first.slipImageUrl, /^\/api\/uploads\/deposits\/.+\.webp$/);
    assert.doesNotMatch(JSON.stringify(first), /companyId|verifiedBy|submittedById/);
    const slipPath = first.slipImageUrl as string;
    assert.equal((await request(slipPath, "GET", manager.cookie)).status, 200);
    assert.equal((await request(slipPath, "GET", other.cookie)).status, 403);
    assert.equal((await request(slipPath, "GET", admin.cookie)).status, 200);
    assert.equal((await request("/api/uploads/deposits/00000000-0000-4000-8000-000000000000.webp", "GET", admin.cookie)).status, 404);

    for (let index = 2; index <= 6; index += 1) {
      const response = await request("/api/cash-deposits", "POST", manager.cookie, { ...deposit, amount: `${index}00`, referenceNo: `REF-${index}` });
      assert.equal(response.status, 201); deposits.push(BigInt((await response.json()).id));
    }
    const otherDeposit = await request("/api/cash-deposits", "POST", other.cookie, { ...deposit, shopId: String(shops[1]) });
    assert.equal(otherDeposit.status, 201); deposits.push(BigInt((await otherDeposit.json()).id));
    const listing = await (await request("/api/cash-deposits", "GET", manager.cookie)).json();
    assert.equal(listing.rows.length, 5);
    assert.deepEqual(listing.rows.map((row: { id: string }) => row.id), deposits.slice(1, 6).reverse().map(String));
    assert.doesNotMatch(JSON.stringify(listing), /outputVat|mdr|netSettlement|companyId|settledAmount|summary/i);

    for (const body of [{ action: "VERIFY" }, { action: "REJECT", rejectionReason: "No" }]) {
      assert.equal((await request(`/api/cash-deposits/${first.id}`, "PATCH", manager.cookie, body)).status, 403);
    }
    assert.equal((await request(`/api/cash-deposits/${first.id}`, "DELETE", admin.cookie)).status, 405);
    const noReason = await request(`/api/cash-deposits/${first.id}`, "PATCH", admin.cookie, { action: "REJECT" });
    assert.equal(noReason.status, 400); assert.equal((await noReason.json()).error, "REJECTION_REASON_REQUIRED");
    assert.equal((await request("/api/cash-deposits/999999999999", "PATCH", admin.cookie, { action: "VERIFY" })).status, 404);
    const adminView = await request(`/api/cash-deposits?companyId=${company.id}&shopId=${shops[0]}&status=SUBMITTED`, "GET", admin.cookie);
    assert.equal(adminView.status, 200);
    const adminData = await adminView.json();
    assert.equal(adminData.deposits.length, 6);
    assert.ok(adminData.summary.kpis.pendingCount >= 7);
    const row = adminData.summary.shops.find((item: { shop: { id: string } }) => item.shop.id === String(shops[0]));
    assert.equal(row.pendingDeposits, "2250.00"); assert.equal(row.cashAtBranch, "0.00");

    const legacy = { shopId: String(shops[0]), saleDate: "2026-12-01", cash: "115", cards: {} };
    const legacyResponse = await request("/api/sales", "POST", manager.cookie, legacy);
    assert.equal(legacyResponse.status, 201);
    const legacyRow = await legacyResponse.json(); sales.push(BigInt(legacyRow.id));
    assert.equal(legacyRow.actualCashCounted, null); assert.equal(legacyRow.cashVariance, null);
    const noNote = await request("/api/sales", "POST", manager.cookie, { ...legacy, saleDate: "2026-12-02", actualCashCounted: "110" });
    assert.equal(noNote.status, 400); assert.equal((await noNote.json()).error, "VARIANCE_NOTE_REQUIRED");
    const counted = await request("/api/sales", "POST", manager.cookie, { ...legacy, saleDate: "2026-12-02", actualCashCounted: "110", varianceNote: "Short change" });
    assert.equal(counted.status, 201);
    const countedRow = await counted.json(); sales.push(BigInt(countedRow.id));
    assert.equal(countedRow.cashVariance, "-5"); assert.equal(countedRow.varianceNote, "Short change");
    const spoofed = await request(`/api/sales/${countedRow.id}`, "PATCH", admin.cookie, { ...legacy, saleDate: "2026-12-02", actualCashCounted: "110", varianceNote: "Short change", cashVariance: "0" });
    assert.equal(spoofed.status, 200); assert.equal((await spoofed.json()).cashVariance, "-5");
    const adminLegacy = await (await request(`/api/sales/${legacyRow.id}`, "GET", admin.cookie)).json();
    assert.equal(adminLegacy.totalGross, "115"); assert.equal(adminLegacy.outputVat, "15"); assert.equal(adminLegacy.cashVariance, null);
    const options = await (await request(`/api/sales/options?shopId=${shops[0]}&saleDate=2026-12-02`, "GET", manager.cookie)).json();
    assert.equal(options.branchCashExpenses, "0.00");
  } finally {
    await prisma.auditLog.deleteMany({ where: { userId: { in: users }, tableName: { in: ["daily_pos_sales", "cash_deposits"] } } });
    await prisma.cashDeposit.deleteMany({ where: { id: { in: deposits }, status: "SUBMITTED" } });
    await prisma.dailyPosSale.deleteMany({ where: { id: { in: sales } } });
    await prisma.userShopAssignment.deleteMany({ where: { userId: { in: users } } });
    await prisma.shop.deleteMany({ where: { id: { in: shops } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    for (const slip of slips) { if (slip) await removeImage(slip); }
    await prisma.$disconnect();
  }
});
