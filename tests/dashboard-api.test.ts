import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { Prisma } from "@prisma/client";
import { dashboardDates } from "../lib/dashboard";
import type { AdminDashboard, ManagerShop } from "../lib/dashboard-types";
import { prisma } from "../lib/prisma";

test("dashboard APIs isolate VAT scopes and restrict managers to assigned active shops", { skip: !process.env.DASHBOARD_TEST_URL }, async () => {
  const base = process.env.DASHBOARD_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`;
  const passwordHash = await hash(password, 10);
  const ids = { users: [] as bigint[], companies: [] as bigint[], shops: [] as bigint[], positions: [] as bigint[],
    employees: [] as bigint[], vehicles: [] as bigint[], suppliers: [] as bigint[], sales: [] as bigint[],
    bills: [] as bigint[], expenses: [] as bigint[] };
  const call = (path: string, method = "GET", cookie = "", data?: object) => fetch(`${base}${path}`, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined, redirect: "manual",
  });
  const date = dashboardDates();
  const offset = (days: number) => new Date(date.today.getTime() + days * 86400000);
  try {
    const roles = await prisma.role.findMany({ where: { roleCode: { in: ["FULL_ACCESS_ADMIN", "SHOP_MANAGER"] } } });
    const login = async (roleCode: string) => {
      const role = roles.find((item) => item.roleCode === roleCode);
      assert.ok(role);
      const user = await prisma.user.create({ data: {
        username: `test-${roleCode}-${suffix}`, fullName: "Temporary dashboard user", roleId: role.id, passwordHash,
      } });
      ids.users.push(user.id);
      const response = await call("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return { user, cookie };
    };
    const admin = await login("FULL_ACCESS_ADMIN");
    const manager = await login("SHOP_MANAGER");
    assert.equal((await call("/api/dashboard/admin")).status, 401);
    assert.equal((await call("/api/dashboard/admin?scope=all", "GET", manager.cookie)).status, 403);
    assert.equal((await call("/api/dashboard/manager", "GET", admin.cookie)).status, 403);
    assert.equal((await call("/api/dashboard/admin?scope=invalid", "GET", admin.cookie)).status, 400);
    for (const path of ["/users", "/companies", "/shops", "/settings/lookups"]) {
      const response = await call(path, "GET", manager.cookie);
      assert.equal(response.status, 307);
      assert.equal(new URL(response.headers.get("location")!, base).pathname, "/");
    }
    const empty = await call("/api/dashboard/manager", "GET", manager.cookie);
    assert.deepEqual((await empty.json()).shops, []);

    const existing = await prisma.company.findMany({ where: { companySlot: { in: [1, 2] } }, select: { id: true, companySlot: true } });
    const companyFor = async (slot: number) => {
      const found = existing.find((company) => company.companySlot === slot);
      if (found) return found;
      const company = await prisma.company.create({ data: {
        companySlot: slot, companyCode: `D${slot}${suffix}`, nameEn: "Temporary", nameAr: "مؤقت",
        vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`,
        crNumber: `D${slot}${suffix}`,
      } });
      ids.companies.push(company.id);
      return company;
    };
    const company1 = await companyFor(1), company2 = await companyFor(2);
    const getAdmin = async (scope: "all" | "slot1" | "slot2") => {
      const response = await call(`/api/dashboard/admin?scope=${scope}`, "GET", admin.cookie);
      assert.equal(response.status, 200);
      return response.json() as Promise<AdminDashboard>;
    };
    const baseline = { all: await getAdmin("all"), slot1: await getAdmin("slot1"), slot2: await getAdmin("slot2") };
    const [category, nationality, expenseCategory] = await Promise.all([
      prisma.shopCategory.findFirstOrThrow(), prisma.nationality.findFirstOrThrow(), prisma.expenseCategory.findFirstOrThrow(),
    ]);
    const position = await prisma.jobPosition.create({ data: { nameEn: `D${suffix}`, nameAr: "اختبار" } });
    ids.positions.push(position.id);
    const makeShop = async (number: number, companyId: bigint, status: string) => {
      const shop = await prisma.shop.create({ data: {
        shopCode: `D${number}${suffix}`, companyId, categoryId: category.id, nameEn: `Dashboard test ${number} ${suffix}`,
        nameAr: `اختبار ${number}`, settlementType: "OWN_STORE", status,
      } });
      ids.shops.push(shop.id);
      return shop;
    };
    const shop1 = await makeShop(1, company1.id, "ACTIVE");
    const shop2 = await makeShop(2, company2.id, "INACTIVE");
    const shop3 = await makeShop(3, company1.id, "ACTIVE");
    await prisma.userShopAssignment.createMany({ data: [{ userId: manager.user.id, shopId: shop1.id }, { userId: manager.user.id, shopId: shop2.id }] });
    const employee1 = await prisma.employee.create({ data: {
      empCode: `D1${suffix}`, shopId: shop1.id, nameEn: "Temporary", nameAr: "مؤقت", phone: "0000000000",
      nationalityId: nationality.id, jobPositionId: position.id, submittedBy: manager.user.id,
      saudiIdExp: offset(-1), baladiyaExp: offset(0), passportExp: offset(4),
    } });
    ids.employees.push(employee1.id);
    const employee2 = await prisma.employee.create({ data: {
      empCode: `D2${suffix}`, shopId: shop2.id, nameEn: "Temporary", nameAr: "مؤقت", phone: "0000000000",
      nationalityId: nationality.id, jobPositionId: position.id, submittedBy: manager.user.id,
      employmentStatus: "INACTIVE", approvalStatus: "APPROVED",
    } });
    ids.employees.push(employee2.id);
    for (const [number, companyId, shopId] of [[1, company1.id, shop1.id], [2, company2.id, shop2.id]] as const) {
      const vehicle = await prisma.vehicle.create({ data: {
        vehicleCode: `D${number}${suffix}`, numberPlateEn: `D${number}${suffix}`, numberPlateAr: "اختبار",
        companyId, shopId,
        ...(number === 1 ? { istimaraExp: offset(3), tameenExp: offset(15), fahasExp: offset(16) } : { operatingCardExp: offset(-1) }),
      } });
      ids.vehicles.push(vehicle.id);
    }
    const anotherDay = date.today.getUTCDate() === 1 ? offset(1) : date.monthStart;
    const sale = async (companyId: bigint, shopId: bigint, saleDate: Date, amount: string) => {
      const item = await prisma.dailyPosSale.create({ data: {
        companyId, shopId, saleDate, totalGross: amount, cashAmt: new Prisma.Decimal(amount).minus(1), visaGross: "1",
        outputVat: "1.25", mdrInputVat: "0.13", netSettlement: amount, postedBy: manager.user.id,
      } });
      ids.sales.push(item.id);
    };
    await sale(company1.id, shop1.id, date.today, "100.05");
    await sale(company1.id, shop1.id, anotherDay, "4.95");
    await sale(company1.id, shop3.id, date.today, "900.00");
    await sale(company2.id, shop2.id, date.today, "33.25");
    const supplier = await prisma.supplier.create({ data: {
      nameEn: `Temporary ${suffix}`, vatTrn: `8${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`,
    } });
    ids.suppliers.push(supplier.id);
    const bill = async (number: number, companyId: bigint, shopId: bigint, amount: string) => {
      const item = await prisma.purchaseBill.create({ data: {
        companyId, shopId, supplierId: supplier.id, billNumber: `D${number}${suffix}`, billDate: date.today,
        amountExclTax: amount, taxAmount: "0.23", totalAmount: amount, paymentMethod: "CASH", createdBy: manager.user.id,
      } });
      ids.bills.push(item.id);
    };
    await bill(1, company1.id, shop1.id, "20.13");
    await bill(2, company1.id, shop3.id, "7.00");
    await bill(3, company2.id, shop2.id, "50.00");
    const expense = async (number: number, companyId: bigint, shopId: bigint | null, amount: string) => {
      const item = await prisma.companyExpense.create({ data: {
        expenseCode: `D${number}${suffix}`, companyId, shopId, categoryId: expenseCategory.id, expenseDate: date.today,
        amountExclVat: amount, vatAmount: "0.07", totalAmount: amount, paymentMethod: "CASH", createdBy: manager.user.id,
      } });
      ids.expenses.push(item.id);
    };
    await expense(1, company1.id, null, "5.37");
    await expense(2, company1.id, shop1.id, "1.25");
    await expense(3, company2.id, shop2.id, "2.00");

    const actual = { all: await getAdmin("all"), slot1: await getAdmin("slot1"), slot2: await getAdmin("slot2") };
    assert.equal(actual.slot1.counts.totalShops - baseline.slot1.counts.totalShops, 2);
    assert.equal(actual.slot2.counts.totalShops - baseline.slot2.counts.totalShops, 1);
    assert.equal(actual.slot1.counts.activeShops - baseline.slot1.counts.activeShops, 2);
    assert.equal(actual.slot2.counts.activeShops - baseline.slot2.counts.activeShops, 0);
    assert.equal(actual.slot1.counts.activeEmployees - baseline.slot1.counts.activeEmployees, 1);
    assert.equal(actual.slot1.counts.activeVehicles - baseline.slot1.counts.activeVehicles, 1);
    assert.equal(actual.slot1.counts.pendingApprovals - baseline.slot1.counts.pendingApprovals, 1);
    for (const [key, count] of Object.entries({ red: 1, orange: 2, yellow: 2, green: 1 })) {
      const band = key as keyof AdminDashboard["expiry"];
      assert.equal(actual.slot1.expiry[band] - baseline.slot1.expiry[band], count);
    }
    assert.equal(actual.slot2.expiry.red - baseline.slot2.expiry.red, 1);
    const delta = (after: string, before: string) => new Prisma.Decimal(after).minus(before).toFixed(2);
    assert.equal(delta(actual.slot1.totals.month.sales, baseline.slot1.totals.month.sales), "1005.00");
    assert.equal(delta(actual.slot1.totals.today.sales, baseline.slot1.totals.today.sales), "1000.05");
    assert.equal(delta(actual.slot2.totals.today.sales, baseline.slot2.totals.today.sales), "33.25");
    assert.equal(delta(actual.slot1.totals.today.bills, baseline.slot1.totals.today.bills), "27.13");
    assert.equal(delta(actual.slot1.totals.today.expenses, baseline.slot1.totals.today.expenses), "6.62");
    assert.equal(delta(actual.all.totals.today.expenses, baseline.all.totals.today.expenses), "8.62");
    assert.equal(delta(actual.slot1.vat.output, baseline.slot1.vat.output), "3.75");
    assert.equal(delta(actual.slot1.vat.input, baseline.slot1.vat.input), "0.99");
    assert.equal(delta(actual.slot1.vat.net, baseline.slot1.vat.net), "2.76");
    assert.equal(delta(actual.slot1.paymentMix.cash, baseline.slot1.paymentMix.cash), "1002.00");
    assert.equal(delta(actual.slot1.paymentMix.card, baseline.slot1.paymentMix.card), "3.00");
    const todayTrend = (dashboard: AdminDashboard) => dashboard.trend.find((item) => item.date === dashboard.asOfDate)!;
    assert.equal(delta(todayTrend(actual.slot1).sales, todayTrend(baseline.slot1).sales), "1000.05");
    assert.equal(delta(todayTrend(actual.slot1).outflow, todayTrend(baseline.slot1).outflow), "33.75");
    assert.ok(actual.slot1.watchlist.length <= 5);
    assert.ok(actual.slot1.watchlist.every((item) => item.severity !== "VALID" && item.company.companySlot === 1));
    assert.deepEqual(actual.slot1.watchlist.map((item) => item.daysRemaining), actual.slot1.watchlist.map((item) => item.daysRemaining).sort((a, b) => a - b));
    assert.ok(actual.slot1.recentShops.some((shop) => shop.id === shop1.id.toString()));
    assert.ok(!actual.slot2.recentShops.some((shop) => shop.id === shop1.id.toString()));
    const managerResponse = await call("/api/dashboard/manager", "GET", manager.cookie);
    assert.equal(managerResponse.status, 200);
    const result: { shops: ManagerShop[] } = await managerResponse.json();
    assert.equal(result.shops.length, 1);
    assert.equal(result.shops[0].id, shop1.id.toString());
    assert.deepEqual(result.shops[0].operations, { salesSubmitted: true, billsCount: 1, expensesCount: 1 });
    assert.deepEqual(Object.keys(result.shops[0]).sort(), ["company", "id", "nameAr", "nameEn", "operations", "shopCode"]);
    assert.doesNotMatch(JSON.stringify(result), /salary|allowance|payroll|totalAmount|totalGross/i);
  } finally {
    for (const id of ids.expenses) await prisma.companyExpense.delete({ where: { id } });
    for (const id of ids.bills) await prisma.purchaseBill.delete({ where: { id } });
    for (const id of ids.sales) await prisma.dailyPosSale.delete({ where: { id } });
    for (const id of ids.vehicles) await prisma.vehicle.delete({ where: { id } });
    for (const id of ids.employees) await prisma.employee.delete({ where: { id } });
    if (ids.users.length && ids.shops.length) await prisma.userShopAssignment.deleteMany({ where: { userId: { in: ids.users }, shopId: { in: ids.shops } } });
    for (const id of ids.shops) await prisma.shop.delete({ where: { id } });
    for (const id of ids.positions) await prisma.jobPosition.delete({ where: { id } });
    for (const id of ids.suppliers) await prisma.supplier.delete({ where: { id } });
    for (const id of ids.companies) await prisma.company.delete({ where: { id } });
    for (const id of ids.users) await prisma.user.delete({ where: { id } });
    await prisma.$disconnect();
  }
});
