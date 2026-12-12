import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { calculateExpiry, saudiToday } from "../lib/expiry";
import { prisma } from "../lib/prisma";

test("expiry boundaries use the Saudi calendar day", () => {
  const beforeMidnight = new Date("2026-01-01T20:59:59Z");
  const afterMidnight = new Date("2026-01-01T21:00:00Z");
  assert.equal(saudiToday(beforeMidnight).toISOString(), "2026-01-01T00:00:00.000Z");
  assert.equal(saudiToday(afterMidnight).toISOString(), "2026-01-02T00:00:00.000Z");
  for (const [days, severity] of [[-1, "EXPIRED"], [0, "URGENT"], [3, "URGENT"], [4, "UPCOMING"], [15, "UPCOMING"], [16, "VALID"]] as const) {
    const date = new Date(saudiToday(afterMidnight).getTime() + days * 86_400_000);
    assert.deepEqual(calculateExpiry(date, afterMidnight), { daysRemaining: days, severity });
  }
});

test("alerts enforce RBAC, filters, active statuses and dashboard parity", { skip: !process.env.STEP12_TEST_URL }, async () => {
  const base = process.env.STEP12_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`, passwordHash = await hash(password, 10);
  const companyIds: bigint[] = [], shopIds: bigint[] = [], userIds: bigint[] = [], employeeIds: bigint[] = [], vehicleIds: bigint[] = [];
  let categoryId: bigint | null = null, nationalityId: bigint | null = null, positionId: bigint | null = null;
  const request = (path: string, cookie = "", payload?: object) => fetch(`${base}${path}`, {
    method: payload ? "POST" : "GET", redirect: "manual",
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(payload ? { "Content-Type": "application/json" } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  try {
    async function company(slot: number) {
      const existing = await prisma.company.findUnique({ where: { companySlot: slot } });
      if (existing) return existing;
      const created = await prisma.company.create({ data: { companySlot: slot, companyCode: `A${slot}${suffix}`, nameEn: "Test", nameAr: "اختبار",
        vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`, crNumber: `A${slot}${suffix}` } });
      companyIds.push(created.id); return created;
    }
    const c1 = await company(1), c2 = await company(2);
    let category = await prisma.shopCategory.findFirst();
    if (!category) { category = await prisma.shopCategory.create({ data: { nameEn: `Test ${suffix}`, nameAr: "اختبار" } }); categoryId = category.id; }
    let nationality = await prisma.nationality.findFirst();
    if (!nationality) { nationality = await prisma.nationality.create({ data: { nameEn: `Test ${suffix}`, nameAr: "اختبار" } }); nationalityId = nationality.id; }
    const position = await prisma.jobPosition.create({ data: { nameEn: `Test ${suffix}`, nameAr: "اختبار" } }); positionId = position.id;
    async function login(roleCode: string) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: { username: `step12-${roleCode}-${suffix}`, fullName: "Test", roleId: role.id, passwordHash } });
      userIds.push(user.id);
      const response = await request("/api/auth/login", "", { username: user.username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
      return { user, cookie };
    }
    const admin = await login("FULL_ACCESS_ADMIN"), manager = await login("SHOP_MANAGER");
    for (const companyId of [c1.id, c2.id]) {
      const shop = await prisma.shop.create({ data: { shopCode: `A${shopIds.length}${suffix}`, companyId, categoryId: category.id,
        nameEn: "Test", nameAr: "اختبار", settlementType: "OWN_STORE" } });
      shopIds.push(shop.id);
    }
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shopIds[0] } });
    const day = (offset: number) => new Date(saudiToday().getTime() + offset * 86_400_000);
    for (const status of ["ACTIVE", "ON_LEAVE"]) {
      const employee = await prisma.employee.create({ data: { empCode: `E${status[0]}${suffix}`, shopId: shopIds[0],
        nationalityId: nationality.id, jobPositionId: position.id, nameEn: "Employee", nameAr: "موظف", phone: "0", submittedBy: admin.user.id,
        employmentStatus: status, saudiIdExp: day(-1), baladiyaExp: day(0), passportExp: day(3) } });
      employeeIds.push(employee.id);
    }
    for (const [status, companyId, shopId] of [["MAINTENANCE", c1.id, shopIds[0]], ["INACTIVE", c1.id, shopIds[0]], ["ACTIVE", c2.id, shopIds[1]]] as const) {
      const vehicle = await prisma.vehicle.create({ data: { vehicleCode: `V${vehicleIds.length}${suffix}`, companyId, shopId,
        numberPlateEn: `P${vehicleIds.length}${suffix}`, numberPlateAr: "لوحة", status,
        istimaraExp: day(4), tameenExp: day(15), fahasExp: day(16) } });
      vehicleIds.push(vehicle.id);
    }
    assert.equal((await request("/api/alerts", manager.cookie)).status, 403);
    assert.equal((await request("/alerts", manager.cookie)).status, 307);
    assert.equal((await request("/api/alerts?severity=BAD", admin.cookie)).status, 400);
    const scoped = await request(`/api/alerts?scope=slot1&search=${suffix}`, admin.cookie);
    assert.equal(scoped.status, 200);
    const result = await scoped.json();
    assert.deepEqual(result.summary, { EXPIRED: 1, URGENT: 2, UPCOMING: 2, VALID: 1 });
    assert.deepEqual(result.items.map((item: { daysRemaining: number }) => item.daysRemaining), [-1, 0, 3, 4, 15, 16]);
    assert.ok(result.items.every((item: { company: { companySlot: number } }) => item.company.companySlot === 1));
    assert.doesNotMatch(JSON.stringify(result), /basicSalary|housingAllowance|transportAllowance|otherAllowances|gosiApplicable|grossSalary/i);
    const filtered = await (await request(`/api/alerts?shopId=${shopIds[0]}&entityType=VEHICLE&docType=TAMEEN&severity=ACTION_REQUIRED&search=${suffix}`, admin.cookie)).json();
    assert.equal(filtered.items.length, 1); assert.equal(filtered.items[0].daysRemaining, 15);
    const valid = await (await request(`/api/alerts?scope=slot1&severity=VALID&search=${suffix}`, admin.cookie)).json();
    assert.equal(valid.items.length, 1); assert.deepEqual(valid.summary, result.summary);
    const limited = await (await request(`/api/alerts?scope=slot1&severity=ACTION_REQUIRED&limit=2&search=${suffix}`, admin.cookie)).json();
    assert.equal(limited.items.length, 2); assert.deepEqual(limited.summary, result.summary);
    assert.deepEqual(limited.items.map((item: { daysRemaining: number }) => item.daysRemaining), [-1, 0]);
    const other = await (await request(`/api/alerts?scope=slot2&search=${suffix}`, admin.cookie)).json();
    assert.equal(other.items.length, 3);
    for (const scope of ["all", "slot1", "slot2"]) {
      const [alerts, dashboard] = await Promise.all([
        request(`/api/alerts?scope=${scope}`, admin.cookie).then((response) => response.json()),
        request(`/api/dashboard/admin?scope=${scope}`, admin.cookie).then((response) => response.json()),
      ]);
      assert.deepEqual(dashboard.expiry, { red: alerts.summary.EXPIRED, orange: alerts.summary.URGENT,
        yellow: alerts.summary.UPCOMING, green: alerts.summary.VALID });
    }
  } finally {
    if (vehicleIds.length) await prisma.vehicle.deleteMany({ where: { id: { in: vehicleIds } } });
    if (employeeIds.length) await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
    if (userIds.length) await prisma.userShopAssignment.deleteMany({ where: { userId: { in: userIds } } });
    if (shopIds.length) await prisma.shop.deleteMany({ where: { id: { in: shopIds } } });
    if (positionId) await prisma.jobPosition.delete({ where: { id: positionId } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (categoryId) await prisma.shopCategory.delete({ where: { id: categoryId } });
    if (nationalityId) await prisma.nationality.delete({ where: { id: nationalityId } });
    if (companyIds.length) await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
    await prisma.$disconnect();
  }
});
