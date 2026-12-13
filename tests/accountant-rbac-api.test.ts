import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";

test("three-role RBAC matrix: admin, all/single-company accountants and shop manager", {
  skip: !process.env.ACCOUNTANT_RBAC_TEST_URL,
}, async () => {
  const base = process.env.ACCOUNTANT_RBAC_TEST_URL!, suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Acc-${suffix}!`, passwordHash = await hash(password, 10);
  const users: bigint[] = [], shops: bigint[] = [];
  const request = (path: string, method = "GET", cookie = "", payload?: object) => fetch(`${base}${path}`, {
    method, redirect: "manual",
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(payload ? { "Content-Type": "application/json" } : {}), Origin: base },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const status = async (path: string, cookie: string, method = "GET", payload?: object) => (await request(path, method, cookie, payload)).status;
  try {
    const companies = await prisma.company.findMany({ orderBy: { companySlot: "asc" } });
    assert.ok(companies.length >= 2, "two companies are required for cross-company checks");
    const [own, other] = companies;
    const category = await prisma.shopCategory.findFirstOrThrow();
    async function login(roleCode: string, name: string, allowedCompanyId: bigint | null = null) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: { username: `rbac-${name}-${suffix}`, fullName: "RBAC test", roleId: role.id, passwordHash, allowedCompanyId } });
      users.push(user.id);
      const response = await request("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
      return { user, cookie };
    }
    const admin = await login("FULL_ACCESS_ADMIN", "admin");
    const allAcc = await login("ACCOUNTANT", "acc-all");
    const oneAcc = await login("ACCOUNTANT", "acc-one", own.id);
    const manager = await login("SHOP_MANAGER", "mgr");
    for (const company of [own, other]) {
      const shop = await prisma.shop.create({ data: { shopCode: `RB${company.companySlot}-${suffix}`, companyId: company.id, categoryId: category.id,
        nameEn: "RBAC test", nameAr: "اختبار", settlementType: "OWN_STORE" } });
      shops.push(shop.id);
    }
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shops[0] } });

    const me = await (await request("/api/auth/me", "GET", oneAcc.cookie)).json();
    assert.equal(me.role, "ACCOUNTANT"); assert.equal(me.companyScopeSlot, own.companySlot);

    const financeApis = ["/api/dashboard/admin", "/api/sales", "/api/settlements", "/api/cash-deposits", "/api/bills", "/api/expenses",
      "/api/accounting", "/api/reports?type=executive-summary", "/api/payroll", "/api/alerts", "/api/companies", "/api/suppliers", "/api/partners", "/api/staff-ledger",
      "/api/employees"];
    const financePages = ["/", "/sales", "/settlements", "/cash-control", "/bills", "/expenses", "/accounting", "/reports", "/payroll", "/alerts", "/employees"];
    const adminApis = ["/api/users", "/api/accounting/audit", "/api/shops", "/api/vehicles"];
    const adminPages = ["/settings/lookups", "/users", "/shops", "/audit", "/employee-id-cards", "/employee-labels"];

    for (const path of [...financeApis, ...adminApis]) assert.equal(await status(path, admin.cookie), 200, `admin ${path}`);
    for (const path of [...financePages, "/users", "/settings/lookups"]) assert.equal(await status(path, admin.cookie), 200, `admin page ${path}`);
    assert.notEqual(await status("/api/sales-channels", admin.cookie, "POST", {}), 403);
    assert.notEqual(await status("/api/payroll/999999999999/approve", admin.cookie, "POST", { payDate: "2026-12-12" }), 403);

    for (const acc of [allAcc, oneAcc]) {
      for (const path of financeApis) assert.equal(await status(path, acc.cookie), 200, `accountant ${path}`);
      for (const path of financePages) assert.equal(await status(path, acc.cookie), 200, `accountant page ${path}`);
      for (const path of adminApis) assert.equal(await status(path, acc.cookie), 403, `accountant ${path}`);
      for (const path of adminPages) assert.equal(await status(path, acc.cookie), 307, `accountant page ${path}`);
      assert.equal(await status("/employees/new", acc.cookie), 307);
      assert.equal(await status("/api/users", acc.cookie, "POST", {}), 403);
      assert.equal(await status("/api/companies", acc.cookie, "POST", {}), 403);
      assert.equal(await status("/api/sales-channels", acc.cookie, "POST", {}), 403);
      assert.equal(await status("/api/payroll/999999999999/approve", acc.cookie, "POST", { payDate: "2026-12-12" }), 403);
      assert.equal(await status("/api/employees", acc.cookie, "POST", {}), 403);
      assert.equal(await status(`/api/sales/999999999999`, acc.cookie, "DELETE"), 403);
    }

    // Single-company accountant: cross-company requests are refused, lists are auto-scoped.
    const otherSlot = `slot${other.companySlot}`;
    assert.equal(await status(`/api/dashboard/admin?scope=${otherSlot}`, oneAcc.cookie), 403);
    assert.equal(await status(`/api/sales?scope=${otherSlot}`, oneAcc.cookie), 403);
    assert.equal(await status(`/api/reports?type=executive-summary&scope=${otherSlot}`, oneAcc.cookie), 403);
    assert.equal(await status(`/api/settlements?companyId=${other.id}`, oneAcc.cookie), 403);
    assert.equal(await status(`/api/cash-deposits?companyId=${other.id}`, oneAcc.cookie), 403);
    assert.equal(await status(`/api/settlements?shopId=${shops[1]}`, oneAcc.cookie), 403);
    assert.equal(await status(`/api/dashboard/admin?scope=${otherSlot}`, allAcc.cookie), 200);
    const scopedCompanies = await (await request("/api/companies", "GET", oneAcc.cookie)).json();
    assert.deepEqual(scopedCompanies.map((company: { id: string }) => company.id), [String(own.id)]);
    const deposit = { depositDate: "2026-12-12", amount: "10", bankNameOrAccount: "Bank", referenceNo: "R" };
    assert.equal(await status("/api/cash-deposits", oneAcc.cookie, "POST", { ...deposit, shopId: String(shops[1]) }), 403);
    const ownDeposit = await request("/api/cash-deposits", "POST", oneAcc.cookie, { ...deposit, shopId: String(shops[0]) });
    assert.equal(ownDeposit.status, 201);
    const otherDeposit = await request("/api/cash-deposits", "POST", allAcc.cookie, { ...deposit, shopId: String(shops[1]) });
    assert.equal(otherDeposit.status, 201);
    const otherId = (await otherDeposit.json()).id;
    assert.equal(await status(`/api/cash-deposits/${otherId}`, oneAcc.cookie, "PATCH", { action: "VERIFY" }), 403);
    const scopedList = await (await request("/api/cash-deposits", "GET", oneAcc.cookie)).json();
    assert.ok(scopedList.deposits.length >= 1);
    assert.ok(scopedList.deposits.every((row: { companyId: string; shopId: string }) =>
      row.companyId === String(own.id) && row.shopId !== String(shops[1])));
    assert.ok(scopedList.shops.every((shop: { companyId: string }) => shop.companyId === String(own.id)));
    const reject = await request(`/api/cash-deposits/${otherId}`, "PATCH", allAcc.cookie, { action: "REJECT", rejectionReason: "Test" });
    assert.equal(reject.status, 200);
    const audit = await prisma.auditLog.findMany({ where: { userId: { in: [allAcc.user.id, oneAcc.user.id] } }, select: { action: true } });
    assert.ok(audit.length >= 3);
    assert.ok(audit.every((entry) => entry.action.length <= 20));

    // Shop manager: refused on every admin and finance surface.
    // Own-shop entry screens inside the 6-button shell stay available (latest five, own shops only).
    const managerShell = ["/api/sales", "/api/bills", "/api/expenses", "/api/cash-deposits", "/api/employees", "/api/suppliers"];
    for (const path of [...financeApis.filter((path) => !managerShell.includes(path)), ...adminApis]) {
      assert.equal(await status(path, manager.cookie), 403, `manager ${path}`);
    }
    const managerDeposits = await (await request("/api/cash-deposits", "GET", manager.cookie)).json();
    assert.ok(managerDeposits.rows.length <= 5);
    assert.ok(!("summary" in managerDeposits));
    assert.equal(await status(`/api/sales?shopId=${shops[1]}`, manager.cookie), 403);
    for (const path of [...financePages.filter((path) => path !== "/" && path !== "/employees"), ...adminPages]) {
      assert.equal(await status(path, manager.cookie), 307, `manager page ${path}`);
    }
    assert.equal(await status(`/api/cash-deposits/${otherId}`, manager.cookie, "PATCH", { action: "VERIFY" }), 403);
    const employees = await request("/api/employees", "GET", manager.cookie);
    assert.equal(employees.status, 200);
    assert.doesNotMatch(await employees.text(), /basicSalary|housingAllowance|salary/i);

    // Admin can switch a user's role/scope; the change is audited with a short action code.
    const patch = await request(`/api/users/${allAcc.user.id}`, "PATCH", admin.cookie, { username: allAcc.user.username, fullName: "RBAC test",
      role: "ACCOUNTANT", allowedCompanyId: String(other.id), preferredLang: "en", isActive: true, shopIds: [] });
    assert.equal(patch.status, 200);
    assert.equal((await patch.json()).allowedCompanyId, String(other.id));
    assert.equal(await prisma.auditLog.count({ where: { recordId: allAcc.user.id, tableName: "users", action: "USER_ROLE_SCOPE" } }), 1);
    assert.equal(await status(`/api/dashboard/admin?scope=slot${own.companySlot}`, allAcc.cookie), 403);
  } finally {
    await prisma.cashDeposit.deleteMany({ where: { shopId: { in: shops } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: users } }, { tableName: "users", recordId: { in: users } }] } }).catch(() => undefined);
    await prisma.userShopAssignment.deleteMany({ where: { userId: { in: users } } });
    await prisma.shop.deleteMany({ where: { id: { in: shops } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: users } } }).catch(() => undefined);
  }
});
