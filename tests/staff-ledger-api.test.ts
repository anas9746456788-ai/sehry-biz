import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { hash } from "bcryptjs";
import { saudiToday } from "../lib/expiry";
import { prisma } from "../lib/prisma";
import { calcDeduction, money, parseAdvance, parseLeave } from "../lib/staff-ledger";

test("leave and advance amounts use exact arithmetic and valid input", () => {
  assert.equal(calcDeduction(money("100.00"), money("0.10", true)).toFixed(2), "99.90");
  assert.throws(() => calcDeduction(money("1"), money("1.01")));
  for (const value of ["1.001", "-1", "1e2", "10000000000000"]) assert.throws(() => money(value));
  assert.throws(() => parseLeave({ empId: "1", shopId: "1", date: "2026-02-30", leaveType: "PAID", deductionAmount: "0" }));
  assert.throws(() => parseLeave({ empId: "1", shopId: "1", date: "2026-02-28", leaveType: "PAID", deductionAmount: "1" }));
  assert.throws(() => parseAdvance({ empId: "1", shopId: "1", date: "2099-01-01", amount: "1" }, true));
  assert.throws(() => parseAdvance({ empId: "1", shopId: "1", date: "2020-01-01", amount: "1", monthlyDeduction: "1" }, true));
});

test("staff ledger enforces manager isolation and carries actual advance balances", { skip: !process.env.STAFF_LEDGER_TEST_URL }, async () => {
  const base = process.env.STAFF_LEDGER_TEST_URL!, suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`, passwordHash = await hash(password, 10);
  const companyIds: bigint[] = [], shopIds: bigint[] = [], userIds: bigint[] = [], employeeIds: bigint[] = [];
  let categoryId: bigint | null = null, nationalityId: bigint | null = null, positionId: bigint | null = null;
  const request = (path: string, method = "GET", cookie = "", payload?: object) => fetch(`${base}${path}`, {
    method, redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}), ...(payload ? { "Content-Type": "application/json" } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  try {
    const companies = [];
    for (const slot of [1, 2]) {
      let company = await prisma.company.findUnique({ where: { companySlot: slot } });
      if (!company) {
        company = await prisma.company.create({ data: { companySlot: slot, companyCode: `L${slot}${suffix}`, nameEn: "Test", nameAr: "اختبار",
          vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`, crNumber: `L${slot}${suffix}` } });
        companyIds.push(company.id);
      }
      companies.push(company);
    }
    const category = await prisma.shopCategory.create({ data: { nameEn: `Ledger ${suffix}`, nameAr: "اختبار" } }); categoryId = category.id;
    const nationality = await prisma.nationality.create({ data: { nameEn: `Ledger ${suffix}`, nameAr: "اختبار" } }); nationalityId = nationality.id;
    const position = await prisma.jobPosition.create({ data: { nameEn: `Ledger ${suffix}`, nameAr: "اختبار" } }); positionId = position.id;
    for (let i = 0; i < 2; i++) {
      const shop = await prisma.shop.create({ data: { shopCode: `L${i}${suffix}`, companyId: companies[i].id, categoryId: category.id, nameEn: `Ledger ${i}`, nameAr: "اختبار", settlementType: "OWN_STORE" } });
      shopIds.push(shop.id);
    }
    async function login(roleCode: string) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: { username: `l18-${roleCode}-${suffix}`, fullName: "Ledger test", roleId: role.id, passwordHash } }); userIds.push(user.id);
      const response = await request("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200); const cookie = response.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
      return { user, cookie };
    }
    const admin = await login("FULL_ACCESS_ADMIN"), manager = await login("SHOP_MANAGER");
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shopIds[0] } });
    for (let i = 0; i < 2; i++) {
      const employee = await prisma.employee.create({ data: { empCode: `L${i}${suffix}`, shopId: shopIds[i], nameEn: `Ledger employee ${i}`, nameAr: "اختبار",
        nationalityId: nationality.id, jobPositionId: position.id, phone: "0500000000", basicSalary: "98765.43", submittedBy: admin.user.id, approvalStatus: "APPROVED" } });
      employeeIds.push(employee.id);
    }
    const now = saudiToday(), year = now.getUTCFullYear(), month = now.getUTCMonth();
    const day = (delta: number, d: number) => new Date(Date.UTC(year, month + delta, d)).toISOString().slice(0, 10);
    const input = { kind: "ADVANCE", empId: String(employeeIds[0]), shopId: String(shopIds[0]), date: day(-2, 1), amount: "100.00", monthlyDeduction: "30.00", remarks: "" };
    assert.equal((await request("/api/staff-ledger", "GET", manager.cookie)).status, 403);
    assert.equal((await request("/api/staff-ledger", "POST", manager.cookie, input)).status, 403);
    assert.equal((await request("/staff-ledger", "GET", manager.cookie)).status, 307);
    assert.equal((await request("/api/manager-advances", "POST", manager.cookie, { empId: String(employeeIds[1]), shopId: String(shopIds[1]), date: day(-1, 1), amount: "1" })).status, 403);
    assert.equal((await request("/api/manager-advances", "POST", manager.cookie, { empId: String(employeeIds[1]), shopId: String(shopIds[0]), date: day(-1, 1), amount: "1" })).status, 400);
    const created = await request("/api/staff-ledger", "POST", admin.cookie, input); assert.equal(created.status, 201);
    const advance = await created.json() as { id: string };
    const changedCompany = await request(`/api/shops/${shopIds[0]}`, "PATCH", admin.cookie, { companyId: String(companies[1].id) });
    assert.equal(changedCompany.status, 409);
    assert.equal((await changedCompany.json()).error, "SHOP_HAS_STAFF_HISTORY");
    assert.equal((await request(`/api/staff-ledger/${advance.id}`, "POST", manager.cookie, { action: "DEDUCT", date: day(-1, 2), amount: "30" })).status, 403);
    assert.equal((await request(`/api/staff-ledger/${advance.id}`, "POST", admin.cookie, { action: "DEDUCT", date: day(-1, 2), amount: "30.00" })).status, 200);
    assert.equal((await request(`/api/staff-ledger/${advance.id}`, "POST", admin.cookie, { action: "DEDUCT", date: day(-1, 3), amount: "1" })).status, 409);
    const currentDate = now.toISOString().slice(0, 10);
    assert.equal((await request(`/api/staff-ledger/${advance.id}`, "POST", admin.cookie, { action: "DEDUCT", date: currentDate, amount: "70.01" })).status, 400);
    assert.equal((await request(`/api/staff-ledger/${advance.id}`, "POST", admin.cookie, { action: "DEDUCT", date: currentDate, amount: "20" })).status, 200);
    const leave = { kind: "LEAVE", empId: String(employeeIds[0]), shopId: String(shopIds[0]), date: currentDate, leaveType: "UNPAID", deductionAmount: "25.50", remarks: "test" };
    assert.equal((await request("/api/staff-ledger", "POST", admin.cookie, leave)).status, 201);
    assert.equal((await request("/api/staff-ledger", "POST", admin.cookie, leave)).status, 409);
    assert.equal((await request("/api/staff-ledger", "POST", admin.cookie, { ...leave, date: day(-1, 1), leaveType: "PAID", deductionAmount: "0" })).status, 201);
    const statement = await (await request(`/api/staff-ledger?scope=slot1&employeeId=${employeeIds[0]}&from=${day(0, 1)}`, "GET", admin.cookie)).json();
    assert.equal(statement.totals.opening, "70.00"); assert.equal(statement.totals.closing, "50.00");
    assert.equal(statement.totals.outstanding, "50.00"); assert.equal(statement.totals.unpaidDays, 1);
    assert.equal(statement.statement[0].runningBalance, "50.00");
    const otherScope = await (await request(`/api/staff-ledger?scope=slot2&employeeId=${employeeIds[0]}`, "GET", admin.cookie)).json();
    assert.equal(otherScope.totals.outstanding, "0.00"); assert.equal(otherScope.leaves.length, 0);
    const otherLeave = { ...leave, empId: String(employeeIds[1]), shopId: String(shopIds[1]), leaveType: "PAID", deductionAmount: "0" };
    assert.equal((await request("/api/staff-ledger", "POST", admin.cookie, otherLeave)).status, 201);
    assert.equal((await request(`/api/shops/${shopIds[1]}`, "PATCH", admin.cookie, { companyId: String(companies[0].id) })).status, 409);
    const otherInput = { ...input, empId: String(employeeIds[1]), shopId: String(shopIds[1]), amount: "77", monthlyDeduction: "0" };
    assert.equal((await request("/api/staff-ledger", "POST", admin.cookie, otherInput)).status, 201);
    await prisma.employee.update({ where: { id: employeeIds[0] }, data: { shopId: shopIds[1] } });
    const historical = await (await request(`/api/staff-ledger?scope=slot1&employeeId=${employeeIds[0]}`, "GET", admin.cookie)).json();
    assert.ok(historical.employees.some((employee: { id: string }) => employee.id === String(employeeIds[0])));
    assert.equal(historical.totals.outstanding, "50.00");
    await prisma.employee.update({ where: { id: employeeIds[0] }, data: { shopId: shopIds[0] } });
    const second = await request("/api/staff-ledger", "POST", admin.cookie, { ...input, amount: "3.00", monthlyDeduction: "1.00" });
    assert.equal(second.status, 201); const secondAdvance = await second.json() as { id: string };
    const competing = await Promise.all([1, 2].map(() => request(`/api/staff-ledger/${secondAdvance.id}`, "POST", admin.cookie,
      { action: "DEDUCT", date: currentDate, amount: "1.00" })));
    assert.deepEqual(competing.map((response) => response.status).sort(), [200, 409]);
    assert.equal((await prisma.salaryAdvance.findUniqueOrThrow({ where: { id: BigInt(secondAdvance.id) } })).remainingBalance.toFixed(2), "2.00");
    const third = await request("/api/staff-ledger", "POST", admin.cookie, { ...input, amount: "2.00", monthlyDeduction: "1.00" });
    assert.equal(third.status, 201); const thirdAdvance = await third.json() as { id: string };
    const closed = await request(`/api/staff-ledger/${thirdAdvance.id}`, "POST", admin.cookie, { action: "DEDUCT", date: day(-1, 2), amount: "2.00" });
    assert.equal(closed.status, 200); assert.equal((await closed.json()).status, "CLOSED");
    assert.equal((await request(`/api/staff-ledger/${thirdAdvance.id}`, "POST", admin.cookie, { action: "DEDUCT", date: currentDate, amount: "1" })).status, 409);
    for (let i = 0; i < 6; i++) {
      const result = await request("/api/manager-advances", "POST", manager.cookie, { empId: String(employeeIds[0]), shopId: String(shopIds[0]), date: currentDate, amount: `${i + 1}`, remarks: "" });
      assert.equal(result.status, 201);
      assert.doesNotMatch(JSON.stringify(await result.json()), /monthlyDeduction|remainingBalance|basicSalary|98765/i);
    }
    const visible = await (await request("/api/manager-advances", "GET", manager.cookie)).json();
    assert.equal(visible.rows.length, 5); assert.ok(visible.rows.every((row: { shopId: string }) => row.shopId === String(shopIds[0])));
    assert.ok(visible.employees.every((row: { id: string }) => row.id !== String(employeeIds[1])));
    assert.doesNotMatch(JSON.stringify(visible), /monthlyDeduction|remainingBalance|basicSalary|housingAllowance|98765/i);
    assert.equal((await request("/api/manager-advances", "GET", admin.cookie)).status, 403);
    const dash = await (await request("/api/dashboard/admin?scope=slot1", "GET", admin.cookie)).json();
    const aggregate = await prisma.salaryAdvance.aggregate({ where: { companyId: companies[0].id }, _sum: { remainingBalance: true } });
    assert.equal(dash.staff.advanceBalance, (aggregate._sum.remainingBalance ?? new Prisma.Decimal(0)).toFixed(2));
    assert.ok(await prisma.auditLog.count({ where: { tableName: "salary_advances", recordId: BigInt(advance.id), action: "DEDUCT" } }) === 2);
  } finally {
    if (userIds.length) await prisma.auditLog.deleteMany({ where: { userId: { in: userIds }, tableName: { in: ["employee_leaves", "salary_advances"] } } });
    if (userIds.length) await prisma.employeeLeave.deleteMany({ where: { createdBy: { in: userIds } } });
    if (userIds.length) await prisma.salaryAdvance.deleteMany({ where: { createdBy: { in: userIds } } });
    if (employeeIds.length) await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
    if (userIds.length) await prisma.userShopAssignment.deleteMany({ where: { userId: { in: userIds } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (shopIds.length) await prisma.shop.deleteMany({ where: { id: { in: shopIds } } });
    if (positionId) await prisma.jobPosition.delete({ where: { id: positionId } });
    if (nationalityId) await prisma.nationality.delete({ where: { id: nationalityId } });
    if (categoryId) await prisma.shopCategory.delete({ where: { id: categoryId } });
    if (companyIds.length) await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
    await prisma.$disconnect();
  }
});
