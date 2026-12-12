import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";

test("supplier API is admin-only and validates unique VAT numbers", { skip: !process.env.SUPPLIERS_TEST_URL }, async () => {
  const base = process.env.SUPPLIERS_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`, passwordHash = await hash(password, 10);
  const userIds: bigint[] = [], supplierIds: bigint[] = [];
  const request = (path: string, method = "GET", cookie = "", payload?: object) => fetch(`${base}${path}`, {
    method, redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}), ...(payload ? { "Content-Type": "application/json" } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  try {
    async function login(roleCode: string) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: { username: `s14-${roleCode}-${suffix}`, fullName: "Supplier test", roleId: role.id, passwordHash } });
      userIds.push(user.id);
      const response = await request("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
      return cookie;
    }
    const admin = await login("FULL_ACCESS_ADMIN"), manager = await login("SHOP_MANAGER");
    const vatTrn = `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`;
    const input = { nameEn: `Supplier ${suffix}`, vatTrn };
    const visible = await request("/api/suppliers", "GET", manager);
    assert.equal(visible.status, 200);
    assert.ok((await visible.json() as object[]).every((item) => Object.keys(item).every((key) => ["id", "nameEn", "nameAr", "vatTrn"].includes(key))));
    assert.equal((await request("/api/suppliers", "POST", manager, input)).status, 403);
    assert.equal((await request("/api/suppliers", "POST", admin, { ...input, vatTrn: "123" })).status, 400);
    assert.equal((await request("/api/suppliers", "POST", admin, { ...input, phone: "050123456" })).status, 400);
    assert.equal((await request("/api/suppliers", "POST", admin, { ...input, phone: "05012345a7" })).status, 400);
    const created = await request("/api/suppliers", "POST", admin, { ...input, phone: "0501234567" });
    assert.equal(created.status, 201);
    const supplier = await created.json(); supplierIds.push(BigInt(supplier.id));
    assert.equal((await request("/api/suppliers", "POST", admin, input)).status, 409);
    assert.equal((await request(`/api/suppliers/${supplier.id}`, "GET", manager)).status, 403);
    assert.equal((await request(`/api/suppliers/${supplier.id}`, "PATCH", manager, input)).status, 403);
    assert.equal((await request(`/api/suppliers/${supplier.id}`, "PATCH", admin, { ...input, phone: "123" })).status, 400);
    assert.equal((await request(`/api/suppliers/${supplier.id}`, "PATCH", admin, { ...input, status: "INACTIVE" })).status, 200);
    assert.equal((await request(`/api/suppliers/${supplier.id}`, "DELETE", manager)).status, 403);
    assert.equal((await request(`/api/suppliers/${supplier.id}`, "DELETE", admin)).status, 204);
  } finally {
    if (supplierIds.length) await prisma.supplier.deleteMany({ where: { id: { in: supplierIds } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
});
