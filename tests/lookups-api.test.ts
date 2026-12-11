import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";

test("lookup APIs enforce admin access and manage each lookup type", { skip: !process.env.LOOKUP_TEST_URL }, async () => {
  const base = process.env.LOOKUP_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`;
  const passwordHash = await hash(password, 10);
  const createdUsers: bigint[] = [];
  const created: { type: string; id: string }[] = [];
  let temporaryCompany: string | undefined;
  let temporaryShop: bigint | undefined;
  let temporaryEmployee: bigint | undefined;
  const call = (path: string, method = "GET", cookie = "", data?: object) => fetch(`${base}${path}`, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined, redirect: "manual",
  });
  try {
    const roles = await prisma.role.findMany({ where: { roleCode: { in: ["FULL_ACCESS_ADMIN", "SHOP_MANAGER"] } } });
    const login = async (roleCode: string) => {
      const role = roles.find((item) => item.roleCode === roleCode);
      assert.ok(role);
      const user = await prisma.user.create({ data: {
        username: `test-${roleCode}-${suffix}`, fullName: "Temporary test user", roleId: role.id, passwordHash,
      } });
      createdUsers.push(user.id);
      const response = await call("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return cookie;
    };
    const admin = await login("FULL_ACCESS_ADMIN");
    const manager = await login("SHOP_MANAGER");
    assert.equal((await call("/api/lookups/banks")).status, 401);
    assert.equal((await call("/api/lookups/banks", "GET", manager)).status, 403);
    assert.equal((await call("/api/lookups/banks", "POST", manager, { nameEn: "Forbidden", nameAr: "ممنوع" })).status, 403);
    assert.equal((await call("/settings/lookups", "GET", manager)).status, 307);

    const accountsResponse = await call("/api/lookups/chart-of-accounts", "GET", admin);
    assert.equal(accountsResponse.status, 200);
    const accounts: { id: string; isSystemAccount: boolean }[] = await accountsResponse.json();
    const account = accounts.find((item) => item.isSystemAccount);
    assert.ok(account);
    assert.equal((await call(`/api/lookups/chart-of-accounts/${account.id}`, "DELETE", admin)).status, 405);

    const companiesResponse = await call("/api/companies", "GET", admin);
    assert.equal(companiesResponse.status, 200);
    const companies: { id: string; companySlot: number }[] = await companiesResponse.json();
    let companyId = companies[0]?.id;
    if (!companyId) {
      const response = await call("/api/companies", "POST", admin, {
        companySlot: 1, companyCode: `T${suffix}`, nameEn: "Temporary", nameAr: "مؤقت",
        vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`,
        crNumber: `T${suffix}`, status: "ACTIVE",
      });
      assert.equal(response.status, 201);
      const company: { id: string } = await response.json();
      temporaryCompany = company.id;
      companyId = company.id;
    }

    const named = { nameEn: `Test ${suffix}`, nameAr: "اختبار" };
    const inputs: [string, object][] = [
      ["shop-categories", named], ["expense-categories", { ...named, coaAccountId: account.id }],
      ["job-positions", named], ["departments", named], ["banks", { ...named, wpsBankCode: "05" }],
      ["nationalities", { ...named, isoCode: "TST" }],
      ["card-mdr-rates", { companyId, cardType: "MADA", defaultRatePct: "1.125", effectiveFrom: "2024-02-29" }],
    ];
    for (const [type, data] of inputs) {
      const response = await call(`/api/lookups/${type}`, "POST", admin, data);
      assert.equal(response.status, 201, `${type} create`);
      const row: { id: string; defaultRatePct?: string; vatPct?: string } = await response.json();
      assert.equal(typeof row.id, "string");
      created.push({ type, id: row.id });
      if (type === "card-mdr-rates") {
        assert.equal(row.defaultRatePct, "1.125");
        assert.equal(row.vatPct, "15");
        assert.equal((await call(`/api/lookups/${type}/${row.id}`, "PATCH", admin, { effectiveFrom: "2024-02-30" })).status, 400);
        assert.equal((await call(`/api/lookups/${type}/${row.id}`, "PATCH", admin, { vatPct: "14.50" })).status, 200);
      } else {
        const duplicate = await call(`/api/lookups/${type}`, "POST", admin, data);
        assert.equal(duplicate.status, 409);
        const error: { message: { en: string; ar: string } } = await duplicate.json();
        assert.ok(error.message.en && error.message.ar);
        assert.equal((await call(`/api/lookups/${type}/${row.id}`, "PATCH", admin, { nameAr: "محدث" })).status, 200);
        if (["shop-categories", "expense-categories", "job-positions", "departments"].includes(type)) {
          const toggle = await call(`/api/lookups/${type}/${row.id}`, "PATCH", admin, { isActive: false });
          assert.equal(toggle.status, 200);
          assert.equal((await toggle.json()).isActive, false);
        }
      }
      const list = await call(`/api/lookups/${type}`, "GET", admin);
      assert.equal(list.status, 200);
      const rows: { id: string }[] = await list.json();
      assert.ok(rows.some((item) => item.id === row.id));
    }
    const lookupId = (type: string) => {
      const item = created.find((row) => row.type === type);
      assert.ok(item);
      return BigInt(item.id);
    };
    const shop = await prisma.shop.create({ data: {
      shopCode: `T${suffix}`, companyId: BigInt(companyId), nameEn: "Temporary", nameAr: "مؤقت",
      categoryId: lookupId("shop-categories"), settlementType: "OWN_STORE",
    } });
    temporaryShop = shop.id;
    const employee = await prisma.employee.create({ data: {
      empCode: `T${suffix}`, shopId: shop.id, nameEn: "Temporary", nameAr: "مؤقت", phone: "0000000000",
      nationalityId: lookupId("nationalities"), jobPositionId: lookupId("job-positions"),
      departmentId: lookupId("departments"), bankId: lookupId("banks"), submittedBy: createdUsers[0],
    } });
    temporaryEmployee = employee.id;
    for (const type of ["departments", "banks"]) {
      const id = lookupId(type);
      const response = await call(`/api/lookups/${type}/${id}`, "DELETE", admin);
      assert.equal(response.status, 409);
      assert.equal((await response.json()).error, "LOOKUP_IN_USE");
    }
    const unchanged = await prisma.employee.findUniqueOrThrow({ where: { id: employee.id } });
    assert.equal(unchanged.departmentId, lookupId("departments"));
    assert.equal(unchanged.bankId, lookupId("banks"));
    await prisma.employee.delete({ where: { id: employee.id } });
    temporaryEmployee = undefined;
    await prisma.shop.delete({ where: { id: shop.id } });
    temporaryShop = undefined;
    for (const item of [...created].reverse()) {
      assert.equal((await call(`/api/lookups/${item.type}/${item.id}`, "DELETE", admin)).status, 204);
      created.splice(created.indexOf(item), 1);
    }
  } finally {
    if (temporaryEmployee) await prisma.employee.delete({ where: { id: temporaryEmployee } });
    if (temporaryShop) await prisma.shop.delete({ where: { id: temporaryShop } });
    for (const item of [...created].reverse()) {
      const id = BigInt(item.id);
      switch (item.type) {
        case "shop-categories": await prisma.shopCategory.delete({ where: { id } }); break;
        case "expense-categories": await prisma.expenseCategory.delete({ where: { id } }); break;
        case "job-positions": await prisma.jobPosition.delete({ where: { id } }); break;
        case "departments": await prisma.department.delete({ where: { id } }); break;
        case "banks": await prisma.bank.delete({ where: { id } }); break;
        case "nationalities": await prisma.nationality.delete({ where: { id } }); break;
        case "card-mdr-rates": await prisma.cardMdrRate.delete({ where: { id } }); break;
      }
    }
    if (temporaryCompany) await prisma.company.delete({ where: { id: BigInt(temporaryCompany) } });
    for (const id of createdUsers) await prisma.user.delete({ where: { id } });
    await prisma.$disconnect();
  }
});
