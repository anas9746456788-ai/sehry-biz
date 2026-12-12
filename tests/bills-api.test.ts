import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { hash } from "bcryptjs";
import sharp from "sharp";
import { saudiToday } from "../lib/expiry";
import { prisma } from "../lib/prisma";
import { removeImage } from "../lib/storage";

test("purchase bills enforce shop isolation, VAT, locks and secure uploads", { skip: !process.env.BILLS_TEST_URL }, async () => {
  const base = process.env.BILLS_TEST_URL!, suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`, passwordHash = await hash(password, 10);
  const companyIds: bigint[] = [], shopIds: bigint[] = [], userIds: bigint[] = [], billIds: bigint[] = [], supplierIds: bigint[] = [], uploads: string[] = [];
  let categoryId: bigint | null = null;
  const request = (path: string, method = "GET", cookie = "", payload?: object) => fetch(`${base}${path}`, {
    method, redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}), ...(payload ? { "Content-Type": "application/json" } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  try {
    let company = await prisma.company.findUnique({ where: { companySlot: 1 } });
    if (!company) {
      company = await prisma.company.create({ data: { companySlot: 1, companyCode: `B${suffix}`, nameEn: "Test", nameAr: "اختبار",
        vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`, crNumber: `B${suffix}` } });
      companyIds.push(company.id);
    }
    const category = await prisma.shopCategory.create({ data: { nameEn: `Bill test ${suffix}`, nameAr: "اختبار" } }); categoryId = category.id;
    for (let i = 0; i < 3; i++) {
      const shop = await prisma.shop.create({ data: { shopCode: `B${i}${suffix}`, companyId: company.id, categoryId: category.id, nameEn: `Bill test ${suffix}`, nameAr: "اختبار", settlementType: "OWN_STORE" } });
      shopIds.push(shop.id);
    }
    const supplier = await prisma.supplier.create({ data: { nameEn: `Bill test ${suffix}`, vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}` } }); supplierIds.push(supplier.id);
    async function login(roleCode: string) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: { username: `b14-${roleCode}-${suffix}`, fullName: "Bill test", roleId: role.id, passwordHash } }); userIds.push(user.id);
      const response = await request("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200); const cookie = response.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
      return { user, cookie };
    }
    const admin = await login("FULL_ACCESS_ADMIN"), manager = await login("SHOP_MANAGER");
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shopIds[0] } });
    const input = { shopId: String(shopIds[0]), supplierId: String(supplier.id), billNumber: `B${suffix}`,
      billDate: saudiToday().toISOString().slice(0, 10), amount: "115", basis: "GROSS", taxable: true, paymentMethod: "CASH" };
    const qr = Buffer.concat([[1, supplier.nameEn], [2, supplier.vatTrn], [3, `${input.billDate}T12:00:00+03:00`], [4, "115.00"], [5, "15.00"]].map(([tag, value]) => {
      const bytes = Buffer.from(String(value), "utf8");
      return Buffer.concat([Buffer.from([Number(tag), bytes.length]), bytes]);
    })).toString("base64");
    assert.equal((await request("/api/bills", "POST", manager.cookie, { ...input, amount: "116", qrRawTlv: qr })).status, 400);
    assert.equal((await request("/api/bills", "POST", manager.cookie, { ...input, shopId: String(shopIds[1]) })).status, 403);
    assert.equal((await request(`/api/bills?shopId=${shopIds[1]}`, "GET", manager.cookie)).status, 403);
    assert.equal((await request("/bills", "GET", manager.cookie)).status, 307);
    const created = await request("/api/bills", "POST", manager.cookie, { ...input, qrRawTlv: qr }); assert.equal(created.status, 201);
    const bill = await created.json(); billIds.push(BigInt(bill.id));
    assert.equal(bill.amountExclTax, "100"); assert.equal(bill.taxAmount, "15"); assert.equal(bill.totalAmount, "115");
    assert.doesNotMatch(JSON.stringify(bill), /companyId|balanceDue|paidAmount|basicSalary|allowance/i);
    assert.equal((await request("/api/bills", "POST", manager.cookie, input)).status, 409);
    const otherResponse = await request("/api/bills", "POST", admin.cookie, { ...input, shopId: String(shopIds[1]), billNumber: `${input.billNumber}-other` });
    assert.equal(otherResponse.status, 201); const other = await otherResponse.json(); billIds.push(BigInt(other.id));
    assert.equal((await request(`/api/bills/${other.id}`, "GET", manager.cookie)).status, 404);
    assert.equal((await request(`/api/bills/${other.id}`, "PATCH", manager.cookie, input)).status, 403);
    const forbiddenForm = new FormData(); forbiddenForm.set("billId", other.id);
    forbiddenForm.set("file", new Blob([new Uint8Array(Buffer.from("%PDF-1.4\n%%EOF\n"))], { type: "application/pdf" }), "test.pdf");
    assert.equal((await fetch(`${base}/api/bills/upload`, { method: "POST", headers: { Cookie: manager.cookie }, body: forbiddenForm })).status, 403);
    const visible = await (await request("/api/bills", "GET", manager.cookie)).json();
    assert.equal(visible.summary, null); assert.deepEqual(visible.rows.map((r: { id: string }) => r.id), [bill.id]);
    assert.doesNotMatch(JSON.stringify(visible), /companyId|balanceDue|paidAmount|basicSalary|allowance/i);
    assert.equal((await request(`/api/bills/${bill.id}`, "PATCH", manager.cookie, { ...input, amount: "100", basis: "NET" })).status, 200);
    assert.equal((await request(`/api/bills/${bill.id}`, "PATCH", manager.cookie, { action: "LOCK" })).status, 403);
    assert.equal((await request(`/api/bills/${bill.id}`, "DELETE", manager.cookie)).status, 403);
    for (const [type, bytes] of [["image/png", await sharp({ create: { width: 20, height: 20, channels: 3, background: "#abcdef" } }).png().toBuffer()], ["application/pdf", Buffer.from("%PDF-1.4\n%%EOF\n")]] as const) {
      const form = new FormData(); form.set("billId", bill.id); form.set("file", new Blob([new Uint8Array(bytes)], { type }), type === "application/pdf" ? "test.pdf" : "test.png");
      const result = await fetch(`${base}/api/bills/upload`, { method: "POST", headers: { Cookie: manager.cookie }, body: form });
      assert.equal(result.status, 200); const updated = await result.json(); uploads.push(updated.billPhotoUrl);
      const download = await request(updated.billPhotoUrl, "GET", manager.cookie);
      assert.equal(download.status, 200); assert.equal(download.headers.get("content-type"), type === "application/pdf" ? type : "image/webp");
    }
    assert.equal((await request(uploads[0], "GET", manager.cookie)).status, 404);
    const date = saudiToday(), tomorrow = new Date(date.getTime() + 86400000);
    const monthStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
    const nextMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
    for (const scope of ["all", "slot1", "slot2"]) {
      const dashboard = await (await request(`/api/dashboard/admin?scope=${scope}`, "GET", admin.cookie)).json();
      const companyFilter = scope === "all" ? {} : { company: { companySlot: scope === "slot1" ? 1 : 2 } };
      for (const [period, start, end] of [["today", date, tomorrow], ["month", monthStart, nextMonth]] as const) {
        const sum = await prisma.purchaseBill.aggregate({ where: { billDate: { gte: start, lt: end }, ...companyFilter }, _sum: { totalAmount: true } });
        assert.equal(dashboard.totals[period].bills, (sum._sum.totalAmount ?? new Prisma.Decimal(0)).toFixed(2));
      }
    }
    assert.equal((await request(`/api/bills/${bill.id}`, "PATCH", admin.cookie, { action: "LOCK" })).status, 200);
    assert.equal((await request(`/api/bills/${bill.id}`, "PATCH", manager.cookie, input)).status, 409);
    assert.equal((await request(`/api/bills/${bill.id}`, "DELETE", admin.cookie)).status, 409);
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shopIds[2] } });
    const recentIds: string[] = [];
    for (let i = 0; i < 7; i++) {
      const fixture = await prisma.purchaseBill.create({ data: {
        companyId: company.id, shopId: shopIds[i === 6 ? 1 : i % 2 === 0 ? 0 : 2], supplierId: supplier.id,
        billNumber: `recent-${suffix}-${i}`, billDate: new Date(`2020-01-0${7 - i}T00:00:00Z`),
        createdAt: new Date("2099-01-01T00:00:00Z"), amountExclTax: "100", taxAmount: "15",
        totalAmount: "115", paymentMethod: "CASH", createdBy: admin.user.id,
      } });
      billIds.push(fixture.id);
      if (i < 6) recentIds.push(String(fixture.id));
    }
    const recent = await (await request("/api/bills?recent=1", "GET", manager.cookie)).json();
    assert.equal(recent.summary, null);
    assert.deepEqual(recent.rows.map((row: { id: string }) => row.id), recentIds.reverse().slice(0, 5));
    assert.doesNotMatch(JSON.stringify(recent), /companyId|balanceDue|paidAmount|basicSalary|allowance/i);
    assert.equal((await request(`/api/bills?recent=1&shopId=${shopIds[1]}`, "GET", manager.cookie)).status, 403);
    const adminRecent = await (await request(`/api/bills?recent=1&shopId=${shopIds[0]}`, "GET", admin.cookie)).json();
    assert.equal(adminRecent.rows.length, 4);
    assert.equal(adminRecent.rows[0].id, bill.id);
    await prisma.userShopAssignment.delete({ where: { userId_shopId: { userId: manager.user.id, shopId: shopIds[0] } } });
    assert.equal((await request(uploads[1], "GET", manager.cookie)).status, 404);
    assert.ok(await prisma.auditLog.count({ where: { tableName: "purchase_bills", recordId: { in: billIds }, userId: { in: userIds } } }) >= 4);
  } finally {
    if (userIds.length) await prisma.auditLog.deleteMany({ where: { tableName: "purchase_bills", recordId: { in: billIds }, userId: { in: userIds } } });
    if (billIds.length) await prisma.purchaseBill.deleteMany({ where: { id: { in: billIds } } });
    for (const url of uploads) await removeImage(url);
    if (userIds.length) await prisma.userShopAssignment.deleteMany({ where: { userId: { in: userIds } } });
    if (shopIds.length) await prisma.shop.deleteMany({ where: { id: { in: shopIds } } });
    if (supplierIds.length) await prisma.supplier.deleteMany({ where: { id: { in: supplierIds } } });
    if (categoryId) await prisma.shopCategory.delete({ where: { id: categoryId } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (companyIds.length) await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
    await prisma.$disconnect();
  }
});
