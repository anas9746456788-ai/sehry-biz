import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";

test("financial report API denies unauthenticated and shop manager access", { skip: !process.env.REPORTS_TEST_URL }, async () => {
  const base = process.env.REPORTS_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Reports-${suffix}!`;
  const passwordHash = await hash(password, 10);
  const users: bigint[] = [];
  const request = (path: string, method = "GET", cookie = "", body?: object) => fetch(`${base}${path}`, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined, redirect: "manual",
  });
  try {
    const roles = await prisma.role.findMany({ where: { roleCode: { in: ["FULL_ACCESS_ADMIN", "SHOP_MANAGER"] } } });
    const managerRole = roles.find((role) => role.roleCode === "SHOP_MANAGER");
    const adminRole = roles.find((role) => role.roleCode === "FULL_ACCESS_ADMIN");
    assert.ok(managerRole && adminRole);
    const manager = await prisma.user.create({ data: {
      username: `reports-manager-${suffix}`, fullName: "Temporary reports manager", roleId: managerRole.id, passwordHash,
    } });
    users.push(manager.id);
    const admin = await prisma.user.create({ data: {
      username: `reports-admin-${suffix}`, fullName: "Temporary reports admin", roleId: adminRole.id, passwordHash,
    } });
    users.push(admin.id);
    assert.equal((await request("/api/reports?type=executive-summary")).status, 401);

    const login = async (username: string) => {
      const response = await request("/api/auth/login", "POST", "", { username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return cookie;
    };
    const managerCookie = await login(manager.username);
    const denied = await request("/api/reports?type=executive-summary", "GET", managerCookie);
    assert.equal(denied.status, 403);
    assert.doesNotMatch(await denied.text(), /salary|allowance|payroll/i);
    const managerPage = await request("/reports", "GET", managerCookie);
    assert.ok(managerPage.status === 200 || managerPage.status === 307);
    assert.doesNotMatch(await managerPage.text(), /Financial Reports/);

    const adminCookie = await login(admin.username);
    assert.equal((await request("/reports", "GET", adminCookie)).status, 200);
    const report = await request("/api/reports?type=executive-summary&scope=all", "GET", adminCookie);
    assert.equal(report.status, 200);
    assert.deepEqual(Object.keys(await report.json()).sort(), ["companies", "columns", "from", "rows", "scope", "shops", "summary", "to", "truncated", "type"].sort());
    for (const type of ["shop-pnl", "balance-sheet", "cash-flow", "budget-vs-actual", "vat-summary"] as const) {
      const response = await request(`/api/reports?type=${type}&scope=all`, "GET", adminCookie);
      assert.equal(response.status, 200, `${type} report should load`);
      const body = await response.json() as { type: string; rows: unknown[]; companies: { nameEn: string; nameAr: string }[] };
      assert.equal(body.type, type);
      assert.ok(Array.isArray(body.rows));
      assert.ok(body.companies.every((company) => !/VAT\s*[12]/i.test(company.nameEn) && !/VAT\s*[12]/i.test(company.nameAr)));
    }
    for (const dataset of ["journal", "sales", "bills", "expenses", "budgets"] as const) {
      const response = await request(`/api/reports?type=builder&dataset=${dataset}`, "GET", adminCookie);
      assert.equal(response.status, 200, `${dataset} report source should load`);
    }
    assert.equal((await request("/api/reports?type=builder&columns=passwordHash", "GET", adminCookie)).status, 400);
  } finally {
    for (const id of users) await prisma.user.delete({ where: { id } });
    await prisma.$disconnect();
  }
});
