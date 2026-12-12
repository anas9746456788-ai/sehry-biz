import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";

test("accounting routes and reports are strictly admin-only", { skip: !process.env.ACCOUNTING_TEST_URL }, async () => {
  const base = process.env.ACCOUNTING_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`;
  const passwordHash = await hash(password, 10);
  const userIds: bigint[] = [];
  const call = (path: string, method = "GET", cookie = "", body?: object) => fetch(`${base}${path}`, {
    method, redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}),
      ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  try {
    const login = async (roleCode: string) => {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: {
        username: `gl-${roleCode}-${suffix}`, fullName: "Accounting test", roleId: role.id, passwordHash,
      } });
      userIds.push(user.id);
      const response = await call("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return cookie;
    };
    const admin = await login("FULL_ACCESS_ADMIN");
    const manager = await login("SHOP_MANAGER");
    assert.equal((await call("/api/accounting", "GET", manager)).status, 403);
    assert.equal((await call("/api/accounting/audit", "GET", manager)).status, 403);
    assert.equal((await call("/api/accounting", "POST", manager, { confirm: true, scope: "all" })).status, 403);
    assert.equal((await call("/api/accounting/1/reverse", "POST", manager,
      { date: "2026-01-01", reason: "test" })).status, 403);
    assert.equal((await call("/accounting", "GET", manager)).status, 307);
    const report = await call("/api/accounting", "GET", admin);
    assert.equal(report.status, 200);
    const data = await report.json();
    assert.equal(data.scope, "all");
    assert.equal(typeof data.pending.total, "number");
    assert.ok(Array.isArray(data.companies));
    assert.ok(Array.isArray(data.entries));
    assert.equal((await call("/api/accounting/audit", "GET", admin)).status, 200);
    assert.equal((await call("/api/accounting", "GET")).status, 401);
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
