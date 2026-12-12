import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { hash } from "bcryptjs";
import { saudiToday } from "../lib/expiry";
import { parsePartner, parseLink, parsePartnerTransaction, partnerMoney } from "../lib/partners";
import { prisma } from "../lib/prisma";

test("partner inputs enforce decimal precision, dates, terms and Saudi mobiles", () => {
  assert.equal(partnerMoney("0.10").plus(partnerMoney("0.20")).toFixed(2), "0.30");
  for (const value of ["-1", "1.001", "1e2", "10000000000000", "", "abc"]) assert.throws(() => partnerMoney(value, true));
  assert.throws(() => partnerMoney("0", true));
  const partner = { nameEn: "Partner", nameAr: "شريك", phone: "0500000000", status: "ACTIVE" };
  assert.equal(parsePartner(partner).phone, "0500000000");
  assert.throws(() => parsePartner({ ...partner, phone: "1234567890" }));
  assert.throws(() => parseLink({ shopId: "1", settlementType: "FIXED_PAYOUT", monthlyFixedAmount: "0", isActive: true }));
  assert.throws(() => parseLink({ shopId: "1", settlementType: "VARIABLE_ASSET_RECEIPT", monthlyFixedAmount: "1", isActive: true }));
  const transaction = { shopId: "1", txnType: "FIXED_PAYOUT", txnDate: "2026-02-28", txnMonth: "2026-02", amount: "12.34", paymentMethod: "CASH" };
  assert.equal(parsePartnerTransaction(transaction).amount.toFixed(2), "12.34");
  assert.throws(() => parsePartnerTransaction({ ...transaction, txnDate: "2026-02-30" }));
  assert.throws(() => parsePartnerTransaction({ ...transaction, txnMonth: "2026-13" }));
});

test("partners are admin-only, scoped, auditable and total exact recorded transactions", { skip: !process.env.PARTNERS_TEST_URL }, async () => {
  const base = process.env.PARTNERS_TEST_URL!, suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`, passwordHash = await hash(password, 10);
  const companyIds: bigint[] = [], shopIds: bigint[] = [], userIds: bigint[] = [], partnerIds: bigint[] = [], transactionIds: bigint[] = [];
  let categoryId: bigint | null = null;
  const request = (path: string, method = "GET", cookie = "", payload?: object) => fetch(`${base}${path}`, {
    method, redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}), ...(payload ? { "Content-Type": "application/json" } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  try {
    const companies = [];
    for (const slot of [1, 2]) {
      let company = await prisma.company.findUnique({ where: { companySlot: slot } });
      if (!company) {
        company = await prisma.company.create({ data: { companySlot: slot, companyCode: `P${slot}${suffix}`, nameEn: "Test", nameAr: "اختبار",
          vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`, crNumber: `P${slot}${suffix}` } });
        companyIds.push(company.id);
      }
      companies.push(company);
    }
    const category = await prisma.shopCategory.create({ data: { nameEn: `Partner ${suffix}`, nameAr: "اختبار" } }); categoryId = category.id;
    for (let i = 0; i < 2; i++) {
      const shop = await prisma.shop.create({ data: { shopCode: `P${i}${suffix}`, companyId: companies[i].id, categoryId: category.id, nameEn: `Partner ${i}`, nameAr: "شريك",
        settlementType: i ? "VARIABLE_ASSET_RECEIPT" : "PARTNER_FIXED_PAYOUT" } });
      shopIds.push(shop.id);
    }
    async function login(roleCode: string) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: { username: `p17-${roleCode}-${suffix}`, fullName: "Partner test", roleId: role.id, passwordHash } }); userIds.push(user.id);
      const response = await request("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200); const cookie = response.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
      return cookie;
    }
    const admin = await login("FULL_ACCESS_ADMIN"), manager = await login("SHOP_MANAGER");
    const input = { nameEn: `Partner ${suffix}`, nameAr: "شريك اختبار", phone: "0500000000", status: "ACTIVE" };
    assert.equal((await request("/api/partners", "GET", manager)).status, 403);
    assert.equal((await request("/api/partners", "POST", manager, input)).status, 403);
    assert.equal((await request("/partners", "GET", manager)).status, 307);
    const created = await request("/api/partners", "POST", admin, input); assert.equal(created.status, 201);
    const partner = await created.json() as { id: string; partnerCode: string }; partnerIds.push(BigInt(partner.id));
    assert.match(partner.partnerCode, /^PRT-\d{4,16}$/);
    assert.equal((await request(`/api/partners/${partner.id}`, "GET", manager)).status, 403);
    assert.equal((await request(`/api/partners/${partner.id}`, "PATCH", manager, input)).status, 403);
    assert.equal((await request(`/api/partners/${partner.id}/links`, "POST", manager, {})).status, 403);
    assert.equal((await request(`/api/partners/${partner.id}/transactions`, "POST", manager, {})).status, 403);
    const linkInput = (index: number) => ({ shopId: String(shopIds[index]), settlementType: index ? "VARIABLE_ASSET_RECEIPT" : "FIXED_PAYOUT", monthlyFixedAmount: index ? "0" : "1200.00", isActive: true });
    assert.equal((await request(`/api/partners/${partner.id}/links`, "POST", admin, { ...linkInput(0), settlementType: "VARIABLE_ASSET_RECEIPT", monthlyFixedAmount: "0" })).status, 400);
    for (const index of [0, 1]) assert.equal((await request(`/api/partners/${partner.id}/links`, "POST", admin, linkInput(index))).status, 200);
    const date = saudiToday().toISOString().slice(0, 10), month = date.slice(0, 7);
    const entry = (index: number, amount: string) => ({ shopId: String(shopIds[index]), txnType: index ? "VARIABLE_ASSET_RECEIPT" : "FIXED_PAYOUT",
      txnMonth: month, txnDate: date, amount, paymentMethod: "TRANSFER", refNo: "test", remarks: "" });
    assert.equal((await request(`/api/partners/${partner.id}/transactions`, "POST", admin, { ...entry(0, "1"), txnType: "VARIABLE_ASSET_RECEIPT" })).status, 400);
    for (const [index, amount] of [[0, "12.34"], [1, "0.10"], [1, "0.20"]] as const) {
      const result = await request(`/api/partners/${partner.id}/transactions`, "POST", admin, entry(index, amount)); assert.equal(result.status, 201);
      const row = await result.json() as { id: string; companyId: string; amount: string }; transactionIds.push(BigInt(row.id));
      assert.equal(row.companyId, String(companies[index].id));
    }
    const all = await (await request(`/api/partners/${partner.id}?scope=all`, "GET", admin)).json();
    assert.deepEqual(all.totals, { payout: "12.34", receipt: "0.30" });
    assert.deepEqual(all.trend, [{ month, amount: "0.30" }]);
    assert.equal(all.rows.length, 3);
    for (const [scope, expected, ids] of [["slot1", { payout: "12.34", receipt: "0.00" }, [String(shopIds[0])]], ["slot2", { payout: "0.00", receipt: "0.30" }, [String(shopIds[1])]]] as const) {
      const data = await (await request(`/api/partners/${partner.id}?scope=${scope}`, "GET", admin)).json();
      assert.deepEqual(data.totals, expected); assert.ok(data.rows.every((row: { shopId: string }) => ids.includes(row.shopId)));
      const dash = await (await request(`/api/dashboard/admin?scope=${scope}`, "GET", admin)).json();
      for (const type of ["FIXED_PAYOUT", "VARIABLE_ASSET_RECEIPT"]) {
        const sum: { _sum: { amount: Prisma.Decimal | null } } = await prisma.partnerTransaction.aggregate({ where: { companyId: companies[scope === "slot1" ? 0 : 1].id, txnType: type,
          txnDate: { gte: new Date(`${month}-01T00:00:00Z`), lt: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)) } }, _sum: { amount: true } });
        assert.equal(dash.totals.month[type === "FIXED_PAYOUT" ? "partnerPayouts" : "partnerReceipts"], (sum._sum.amount ?? new Prisma.Decimal(0)).toFixed(2));
      }
    }
    assert.equal((await request(`/api/partners/${partner.id}/links`, "POST", admin, { ...linkInput(0), isActive: false })).status, 200);
    assert.equal((await request(`/api/partners/${partner.id}/transactions`, "POST", admin, entry(0, "1"))).status, 400);
    assert.ok(await prisma.auditLog.count({ where: { userId: { in: userIds }, tableName: { in: ["partners", "partner_shop_links", "partner_transactions"] } } }) >= 7);
  } finally {
    if (userIds.length) await prisma.auditLog.deleteMany({ where: { userId: { in: userIds }, tableName: { in: ["partners", "partner_shop_links", "partner_transactions"] } } });
    if (transactionIds.length) await prisma.partnerTransaction.deleteMany({ where: { id: { in: transactionIds } } });
    if (partnerIds.length) await prisma.partnerShopLink.deleteMany({ where: { partnerId: { in: partnerIds } } });
    if (partnerIds.length) await prisma.partner.deleteMany({ where: { id: { in: partnerIds } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (shopIds.length) await prisma.shop.deleteMany({ where: { id: { in: shopIds } } });
    if (categoryId) await prisma.shopCategory.delete({ where: { id: categoryId } });
    if (companyIds.length) await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
    await prisma.$disconnect();
  }
});
