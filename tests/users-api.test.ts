import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";

test("admin-created managers are active by default and cannot access user administration", { skip: !process.env.USERS_TEST_URL }, async () => {
  const base = process.env.USERS_TEST_URL!, suffix = randomUUID().replaceAll("-", "");
  const password = `Test-${suffix}!`, ids: bigint[] = [];
  const call = (path: string, method = "GET", cookie = "", data?: object) => fetch(`${base}${path}`, {
    method, redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  try {
    const role = await prisma.role.findUniqueOrThrow({ where: { roleCode: "FULL_ACCESS_ADMIN" } });
    const admin = await prisma.user.create({ data: { username: `test-admin-${suffix}`, fullName: "Test admin",
      passwordHash: await hash(password, 10), roleId: role.id } });
    ids.push(admin.id);
    const adminLogin = await call("/api/auth/login", "POST", "", { username: admin.username, password });
    assert.equal(adminLogin.status, 200);
    const adminCookie = adminLogin.headers.get("set-cookie")?.split(";")[0]; assert.ok(adminCookie);
    const payload = { username: `test-manager-${suffix}`, fullName: "Test manager", password,
      role: "SHOP_MANAGER", preferredLang: "en", shopIds: [] };
    const creation = await call("/api/users", "POST", adminCookie, payload);
    assert.equal(creation.status, 201);
    const created = await creation.json(); ids.push(BigInt(created.id));
    assert.equal(created.isActive, true); assert.equal(created.role.roleCode, "SHOP_MANAGER");
    assert.ok(!("passwordHash" in created));
    const login = await call("/api/auth/login", "POST", "", { username: payload.username, password });
    assert.equal(login.status, 200);
    const managerCookie = login.headers.get("set-cookie")?.split(";")[0]; assert.ok(managerCookie);
    assert.equal((await call("/api/dashboard/manager", "GET", managerCookie)).status, 200);
    for (const [path, method] of [["/api/users", "GET"], ["/api/users", "POST"], [`/api/users/${created.id}`, "GET"]] as const) {
      assert.equal((await call(path, method, managerCookie, method === "POST" ? payload : undefined)).status, 403);
    }
    assert.equal((await call(`/api/users/${created.id}`, "PATCH", adminCookie, { ...payload, isActive: false })).status, 200);
    assert.equal((await call("/api/auth/login", "POST", "", { username: payload.username, password })).status, 401);
  } finally {
    if (ids.length) await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  }
});
