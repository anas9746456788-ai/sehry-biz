import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";

test("admin-created managers are active by default and cannot access user administration", { skip: !process.env.USERS_TEST_URL }, async () => {
  const base = process.env.USERS_TEST_URL!, suffix = randomUUID().replaceAll("-", "");
  const password = `Test-${suffix}!`, ids: bigint[] = [];
  let companyId: bigint | undefined, shopId: bigint | undefined, categoryId: bigint | undefined;
  let nationalityId: bigint | undefined, positionId: bigint | undefined;
  const employees: bigint[] = [];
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
    let company = await prisma.company.findFirst();
    if (!company) {
      company = await prisma.company.create({ data: { companySlot: 1, companyCode: `T${suffix.slice(0, 12)}`,
        nameEn: "Test company", nameAr: "شركة اختبار", vatTrn: "999999999999999", crNumber: `T${suffix.slice(0, 20)}` } });
      companyId = company.id;
    }
    const category = await prisma.shopCategory.create({ data: { nameEn: `Test ${suffix}`, nameAr: "اختبار" } }); categoryId = category.id;
    const nationality = await prisma.nationality.create({ data: { nameEn: `Test ${suffix}`, nameAr: "اختبار" } }); nationalityId = nationality.id;
    const position = await prisma.jobPosition.create({ data: { nameEn: `Test ${suffix}`, nameAr: "اختبار" } }); positionId = position.id;
    const shop = await prisma.shop.create({ data: { shopCode: `T${suffix.slice(0, 12)}`, companyId: company.id, categoryId: category.id,
      nameEn: "Test shop", nameAr: "محل اختبار", settlementType: "OWN_STORE" } }); shopId = shop.id;
    const employee = await prisma.employee.create({ data: { empCode: `T${suffix.slice(0, 12)}`, shopId: shop.id,
      nationalityId: nationality.id, jobPositionId: position.id, nameEn: "Test employee", nameAr: "موظف اختبار",
      phone: "0500000000", submittedBy: admin.id, basicSalary: "12345" } }); employees.push(employee.id);
    const inactive = await prisma.employee.create({ data: { empCode: `I${suffix.slice(0, 12)}`, shopId: shop.id,
      nationalityId: nationality.id, jobPositionId: position.id, nameEn: "Inactive", nameAr: "غير نشط",
      phone: "0500000000", submittedBy: admin.id, employmentStatus: "INACTIVE" } }); employees.push(inactive.id);
    const options = await (await call("/api/users", "GET", adminCookie)).json();
    const option = options.employees.find((item: { id: string }) => item.id === String(employee.id));
    assert.ok(option); assert.equal(option.shopId, String(shop.id));
    assert.ok(!JSON.stringify(option).includes("12345"));
    assert.ok(!options.employees.some((item: { id: string }) => item.id === String(inactive.id)));
    const payload = { username: `test-manager-${suffix}`, fullName: employee.nameEn, password,
      role: "SHOP_MANAGER", preferredLang: "en", shopIds: [String(shop.id)], employeeId: String(employee.id) };
    for (const employeeId of [String(inactive.id), "9223372036854775807", "-1"]) {
      assert.equal((await call("/api/users", "POST", adminCookie, { ...payload, employeeId })).status, 400);
    }
    const creation = await call("/api/users", "POST", adminCookie, payload);
    assert.equal(creation.status, 201);
    const created = await creation.json(); ids.push(BigInt(created.id));
    assert.equal(created.isActive, true); assert.equal(created.role.roleCode, "SHOP_MANAGER");
    assert.equal(created.empId, String(employee.id)); assert.deepEqual(created.shopAssignments.map((item: { shopId: string }) => item.shopId), [String(shop.id)]);
    assert.ok(!("passwordHash" in created));
    const login = await call("/api/auth/login", "POST", "", { username: payload.username, password });
    assert.equal(login.status, 200);
    const managerCookie = login.headers.get("set-cookie")?.split(";")[0]; assert.ok(managerCookie);
    assert.equal((await call("/api/dashboard/manager", "GET", managerCookie)).status, 200);
    for (const [path, method] of [["/api/users", "GET"], ["/api/users", "POST"], [`/api/users/${created.id}`, "GET"]] as const) {
      assert.equal((await call(path, method, managerCookie, method === "POST" ? payload : undefined)).status, 403);
    }
    assert.equal((await call(`/api/users/${created.id}`, "PATCH", adminCookie, { ...payload, employeeId: undefined, isActive: false })).status, 200);
    assert.equal((await call("/api/auth/login", "POST", "", { username: payload.username, password })).status, 401);
  } finally {
    if (ids.length) await prisma.user.deleteMany({ where: { id: { in: ids } } });
    if (employees.length) await prisma.employee.deleteMany({ where: { id: { in: employees } } });
    if (shopId) await prisma.shop.delete({ where: { id: shopId } });
    if (categoryId) await prisma.shopCategory.delete({ where: { id: categoryId } });
    if (nationalityId) await prisma.nationality.delete({ where: { id: nationalityId } });
    if (positionId) await prisma.jobPosition.delete({ where: { id: positionId } });
    if (companyId) await prisma.company.delete({ where: { id: companyId } });
    await prisma.$disconnect();
  }
});
