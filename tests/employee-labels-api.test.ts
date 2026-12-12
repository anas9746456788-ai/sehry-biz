import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";

test("employee labels enforce admin access and audit calibration", { skip: !process.env.LABELS_TEST_URL }, async () => {
  const base = process.env.LABELS_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const password = `Test-${suffix}!`;
  const passwordHash = await hash(password, 10);
  const users: bigint[] = [];
  let auditId: bigint | undefined;
  let companyId: bigint | undefined, shopId: bigint | undefined, employeeId: bigint | undefined;
  const call = (method: string, cookie = "", data?: object) => fetch(`${base}/api/employee-labels`, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined, redirect: "manual",
  });
  const template = await prisma.labelPrintTemplate.findUniqueOrThrow({ where: { templateCode: "A4_33_70x25_4MM" } });
  try {
    async function login(roleCode: string) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: { username: `L${suffix}${roleCode}`, fullName: "Labels test", roleId: role.id, passwordHash } });
      users.push(user.id);
      const response = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: user.username, password }) });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return cookie;
    }
    const admin = await login("FULL_ACCESS_ADMIN"), manager = await login("SHOP_MANAGER");
    const company = await prisma.company.create({ data: { companySlot: 1, companyCode: `L${suffix}`, nameEn: "Label company", nameAr: "شركة الملصقات",
      vatTrn: "999999999999999", crNumber: `L${suffix}` } });
    companyId = company.id;
    const [category, nationality, position] = await Promise.all([
      prisma.shopCategory.findFirstOrThrow(), prisma.nationality.findFirstOrThrow(), prisma.jobPosition.findFirstOrThrow(),
    ]);
    const shop = await prisma.shop.create({ data: { companyId, categoryId: category.id, shopCode: `L${suffix}`, nameEn: "Label shop",
      nameAr: "محل الملصقات", settlementType: "OWN_STORE" } });
    shopId = shop.id;
    const employee = await prisma.employee.create({ data: { empCode: `L${suffix}`, shopId, nameEn: "Label employee", nameAr: "موظف الملصقات",
      phone: "0501234567", nationalityId: nationality.id, jobPositionId: position.id, submittedBy: users[0], basicSalary: "6000" } });
    employeeId = employee.id;
    assert.equal((await call("GET")).status, 401);
    assert.equal((await call("GET", manager)).status, 403);
    assert.equal((await call("PATCH", manager, { x: "1", y: "2" })).status, 403);
    assert.equal((await call("PATCH", admin, { x: "1.234", y: "0" })).status, 400);
    const response = await call("GET", admin);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.ok(Array.isArray(data.employees));
    const labelEmployee = data.employees.find((item: { id: string }) => item.id === String(employeeId));
    assert.ok(labelEmployee);
    assert.equal(labelEmployee.shop.company.nameEn, "Label company");
    for (const employee of data.employees) {
      assert.deepEqual(Object.keys(employee).sort(), ["approvalStatus", "empCode", "employmentStatus", "id", "jobPosition", "nameAr", "nameEn", "shop"].sort());
    }
    assert.equal((await call("PATCH", admin, { x: "1.25", y: "-0.50" })).status, 200);
    const changed = await prisma.labelPrintTemplate.findUniqueOrThrow({ where: { id: template.id } });
    assert.equal(changed.offsetXMm.toFixed(2), "1.25");
    assert.equal(changed.offsetYMm.toFixed(2), "-0.50");
    assert.equal(changed.labelWidthMm.toString(), "70");
    assert.equal(changed.labelHeightMm.toString(), "25.4");
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tableName: "label_print_templates", recordId: template.id, userId: users[0], action: "UPDATE" } });
    auditId = audit.id;
  } finally {
    await prisma.labelPrintTemplate.update({ where: { id: template.id }, data: { offsetXMm: template.offsetXMm, offsetYMm: template.offsetYMm } });
    if (auditId) await prisma.auditLog.delete({ where: { id: auditId } });
    if (employeeId) await prisma.employee.delete({ where: { id: employeeId } });
    if (shopId) await prisma.shop.delete({ where: { id: shopId } });
    if (companyId) await prisma.company.delete({ where: { id: companyId } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  }
});
