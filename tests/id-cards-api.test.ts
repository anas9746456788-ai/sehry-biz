import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";

test("employee cards are admin-only and log a serial-only QR payload", { skip: !process.env.ID_CARDS_TEST_URL }, async () => {
  const base = process.env.ID_CARDS_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const password = `Test-${suffix}!`;
  const passwordHash = await hash(password, 10);
  const userIds: bigint[] = [];
  let shopId: bigint | undefined, employeeId: bigint | undefined, templateId: bigint | undefined;
  let companyId: bigint | undefined;
  let issuedSerial: string | undefined;
  const call = (method: string, cookie = "", data?: object) => fetch(`${base}/api/id-cards`, {
    method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined,
    redirect: "manual",
  });
  try {
    async function login(roleCode: string) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({
        data: { username: `C${suffix}${roleCode}`, fullName: "Card test", roleId: role.id, passwordHash },
      });
      userIds.push(user.id);
      const response = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: user.username, password }),
      });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return cookie;
    }

    const admin = await login("FULL_ACCESS_ADMIN");
    const manager = await login("SHOP_MANAGER");
    assert.equal((await call("GET")).status, 401);
    assert.equal((await call("GET", manager)).status, 403);
    assert.equal((await call("POST", manager, { employeeIds: ["1"], mode: "PVC", reason: "ISSUE" })).status, 403);

    const company = await prisma.company.findFirstOrThrow({ where: { status: "ACTIVE" }, orderBy: { companySlot: "asc" } });
    companyId = company.id;
    const [category, nationality, position] = await Promise.all([
      prisma.shopCategory.findFirstOrThrow(),
      prisma.nationality.findFirstOrThrow(),
      prisma.jobPosition.findFirstOrThrow(),
    ]);
    const shop = await prisma.shop.create({
      data: { companyId, categoryId: category.id, shopCode: `C${suffix}`, nameEn: "Card test shop", nameAr: "محل اختبار البطاقة",
        settlementType: "OWN_STORE" },
    });
    shopId = shop.id;
    const employee = await prisma.employee.create({
      data: { empCode: `C${suffix}`, shopId, nameEn: "Card test employee", nameAr: "موظف اختبار البطاقة",
        phone: "0501234567", email: "card@example.test", nationalIdNo: `2${suffix}`, nationalityId: nationality.id,
        jobPositionId: position.id, submittedBy: userIds[0], approvalStatus: "APPROVED", employmentStatus: "ACTIVE" },
    });
    employeeId = employee.id;
    const originalTemplate = await prisma.idCardTemplate.findFirst({ where: { companyId, isActive: true } });
    const before = await call("GET", admin);
    assert.equal(before.status, 200);
    const options = await before.json();
    const selected = options.employees.find((item: { id: string }) => item.id === employee.id.toString());
    assert.ok(selected);
    assert.equal(selected.shop.company.nameEn, company.nameEn);
    assert.ok(!("basicSalary" in selected));
    assert.ok(!("salarySlips" in selected));
    assert.equal((await call("POST", admin, { employeeIds: [employee.id.toString()], mode: "PVC", reason: "OTHER" })).status, 400);
    assert.equal((await call("POST", admin, { employeeIds: [employee.id.toString()], mode: "PVC", reason: "ISSUE" })).status, 201);

    const response = await call("POST", admin, {
      employeeIds: [employee.id.toString()],
      mode: "A4",
      reason: "REPLACEMENT",
    });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.cards.length, 1);
    assert.match(result.cards[0].serial, /^ID-[a-f0-9]{32}$/);
    issuedSerial = result.cards[0].serial;
    assert.equal(result.cards[0].employee.id, employee.id.toString());
    assert.deepEqual(Object.keys(result.cards[0].employee).sort(),
      ["empCode", "email", "id", "jobPosition", "nameAr", "nameEn", "nationalIdNo", "phone", "photoUrl", "shop"].sort());
    const log = await prisma.employeeIdCardLog.findUniqueOrThrow({ where: { cardSerialNo: issuedSerial } });
    assert.equal(log.qrPayload, issuedSerial);
    assert.equal(log.printMode, "A4");
    assert.equal(log.printReason, "REPLACEMENT");
    assert.equal(await prisma.auditLog.count({ where: { tableName: "employee_id_card_logs", recordId: log.id, action: "CREATE" } }), 1);
    assert.equal((await call("POST", admin, { employeeIds: [employee.id.toString(), employee.id.toString()], mode: "A4", reason: "ISSUE" })).status, 400);
    if (!originalTemplate) {
      const created = await prisma.idCardTemplate.findFirstOrThrow({ where: { companyId, isActive: true } });
      templateId = created.id;
      assert.equal(created.orientation, "PORTRAIT");
      assert.equal(created.widthMm.toString(), "54");
      assert.equal(created.heightMm.toString(), "85.6");
    }
  } finally {
    if (employeeId) await prisma.employeeIdCardLog.deleteMany({ where: { empId: employeeId } });
    const recordIds = [employeeId, templateId].filter((id): id is bigint => id !== undefined);
    if (recordIds.length) await prisma.auditLog.deleteMany({
      where: { userId: { in: userIds }, recordId: { in: recordIds },
        tableName: { in: ["employee_id_card_logs", "id_card_templates"] } },
    });
    if (templateId) await prisma.idCardTemplate.delete({ where: { id: templateId } });
    if (employeeId) await prisma.employee.delete({ where: { id: employeeId } });
    if (shopId) await prisma.shop.delete({ where: { id: shopId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (issuedSerial) assert.equal(await prisma.employeeIdCardLog.count({ where: { cardSerialNo: issuedSerial } }), 0);
    void companyId;
  }
});
