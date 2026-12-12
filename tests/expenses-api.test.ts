import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { hash } from "bcryptjs";
import sharp from "sharp";
import { saudiToday } from "../lib/expiry";
import { prisma } from "../lib/prisma";
import { removeImage } from "../lib/storage";

test("expenses enforce shop isolation, VAT, locks, receipts and dashboard totals", { skip: !process.env.EXPENSES_TEST_URL }, async () => {
  const base = process.env.EXPENSES_TEST_URL!, suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`, passwordHash = await hash(password, 10);
  const companyIds: bigint[] = [], shopIds: bigint[] = [], userIds: bigint[] = [], expenseIds: bigint[] = [], uploads: string[] = [];
  let shopCategoryId: bigint | null = null, categoryId: bigint | null = null, accountId: bigint | null = null;
  const employeeIds: bigint[] = [], vehicleIds: bigint[] = [];
  let positionId: bigint | null = null, nationalityId: bigint | null = null;
  const request = (path: string, method = "GET", cookie = "", payload?: object) => fetch(`${base}${path}`, {
    method, redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}), ...(payload ? { "Content-Type": "application/json" } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  try {
    let company = await prisma.company.findUnique({ where: { companySlot: 1 } });
    if (!company) {
      company = await prisma.company.create({ data: { companySlot: 1, companyCode: `E${suffix}`, nameEn: "Test", nameAr: "اختبار",
        vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`, crNumber: `E${suffix}` } });
      companyIds.push(company.id);
    }
    const shopCategory = await prisma.shopCategory.create({ data: { nameEn: `Expense ${suffix}`, nameAr: "اختبار" } }); shopCategoryId = shopCategory.id;
    for (let i = 0; i < 3; i++) {
      const shop = await prisma.shop.create({ data: { shopCode: `E${i}${suffix}`, companyId: company.id, categoryId: shopCategory.id, nameEn: `Expense ${suffix}`, nameAr: "اختبار", settlementType: "OWN_STORE" } });
      shopIds.push(shop.id);
    }
    let account = await prisma.chartOfAccount.findFirst();
    if (!account) { account = await prisma.chartOfAccount.create({ data: { accountCode: `E${suffix}`, nameEn: "Test", nameAr: "اختبار", accountType: "EXPENSE" } }); accountId = account.id; }
    const category = await prisma.expenseCategory.create({ data: { nameEn: `Expense ${suffix}`, nameAr: "اختبار", coaAccountId: account.id } }); categoryId = category.id;
    async function login(roleCode: string) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: { username: `e15-${roleCode}-${suffix}`, fullName: "Expense test", roleId: role.id, passwordHash } }); userIds.push(user.id);
      const response = await request("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200); const cookie = response.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
      return { user, cookie };
    }
    const admin = await login("FULL_ACCESS_ADMIN"), manager = await login("SHOP_MANAGER");
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shopIds[0] } });
    let otherCompany = await prisma.company.findUnique({ where: { companySlot: 2 } });
    if (!otherCompany) {
      otherCompany = await prisma.company.create({ data: { companySlot: 2, companyCode: `F${suffix}`, nameEn: "Test", nameAr: "اختبار",
        vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`, crNumber: `F${suffix}` } });
      companyIds.push(otherCompany.id);
    }
    const otherShop = await prisma.shop.create({ data: { shopCode: `F${suffix}`, companyId: otherCompany.id, categoryId: shopCategory.id,
      nameEn: "Other company", nameAr: "شركة أخرى", settlementType: "OWN_STORE" } }); shopIds.push(otherShop.id);
    const position = await prisma.jobPosition.create({ data: { nameEn: `Expense ${suffix}`, nameAr: "اختبار" } }); positionId = position.id;
    const nationality = await prisma.nationality.create({ data: { nameEn: `Expense ${suffix}`, nameAr: "اختبار" } }); nationalityId = nationality.id;
    for (let i = 0; i < 2; i++) {
      const person = await prisma.employee.create({ data: { empCode: `E${i}${suffix}`, shopId: i ? otherShop.id : shopIds[0],
        nameEn: `Employee ${i}`, nameAr: "موظف", nationalityId: nationality.id, jobPositionId: position.id,
        phone: "0500000000", basicSalary: "98765", submittedBy: admin.user.id } });
      employeeIds.push(person.id);
      const vehicle = await prisma.vehicle.create({ data: { vehicleCode: `E${i}${suffix}`, companyId: i ? otherCompany.id : company.id,
        numberPlateEn: `E${i}${suffix}`, numberPlateAr: "اختبار" } });
      vehicleIds.push(vehicle.id);
    }
    const input = { shopId: String(shopIds[0]), companyId: "", categoryId: String(category.id), expenseDate: saudiToday().toISOString().slice(0, 10),
      amount: "115", basis: "GROSS", taxable: true, paymentMethod: "CASH", refNo: "test", remarks: "" };
    assert.equal((await request("/api/expenses", "POST", manager.cookie, { ...input, shopId: String(shopIds[1]) })).status, 403);
    assert.equal((await request("/api/expenses", "POST", manager.cookie, { ...input, shopId: "", companyId: String(company.id) })).status, 403);
    assert.equal((await request(`/api/expenses?shopId=${shopIds[1]}`, "GET", manager.cookie)).status, 403);
    assert.equal((await request("/api/expenses?shopId=overhead", "GET", manager.cookie)).status, 403);
    assert.equal((await request("/expenses", "GET", manager.cookie)).status, 307);
    const created = await request("/api/expenses", "POST", manager.cookie, input); assert.equal(created.status, 201);
    const expense = await created.json(); expenseIds.push(BigInt(expense.id));
    assert.equal(expense.amountExclVat, "100"); assert.equal(expense.vatAmount, "15"); assert.equal(expense.totalAmount, "115");
    assert.match(expense.expenseCode, /^EXP-\d{4,16}$/);
    assert.doesNotMatch(JSON.stringify(expense), /companyId|basicSalary|allowance/i);
    assert.equal((await request("/api/expenses/references", "GET", manager.cookie)).status, 403);
    const references = await (await request("/api/expenses/references", "GET", admin.cookie)).json();
    assert.ok(references.employees.some((entry: { id: string }) => entry.id === String(employeeIds[0])));
    assert.ok(references.vehicles.some((entry: { id: string }) => entry.id === String(vehicleIds[0])));
    assert.doesNotMatch(JSON.stringify(references), /basicSalary|allowance/i);
    for (const invalid of [{ empId: String(employeeIds[1]) }, { vehicleId: String(vehicleIds[1]) }, { empId: "999999999999999999" }]) {
      assert.equal((await request(`/api/expenses/${expense.id}`, "PATCH", admin.cookie, { ...input, ...invalid })).status, 400);
    }
    assert.equal((await request(`/api/expenses/${expense.id}`, "PATCH", manager.cookie, { ...input, empId: String(employeeIds[0]) })).status, 403);
    const linked = await request(`/api/expenses/${expense.id}`, "PATCH", admin.cookie, { ...input, empId: String(employeeIds[0]), vehicleId: String(vehicleIds[0]) });
    assert.equal(linked.status, 200); const linkedData = await linked.json();
    assert.equal(linkedData.empId, String(employeeIds[0])); assert.equal(linkedData.vehicleId, String(vehicleIds[0]));
    const linkedDetail = await (await request(`/api/expenses/${expense.id}`, "GET", admin.cookie)).json();
    assert.equal(linkedDetail.employee.nameEn, "Employee 0"); assert.equal(linkedDetail.vehicle.vehicleCode, `E0${suffix}`);
    const managerDetail = await (await request(`/api/expenses/${expense.id}`, "GET", manager.cookie)).json();
    assert.doesNotMatch(JSON.stringify(managerDetail), /empId|vehicleId|employee|vehicle|basicSalary|allowance/i);
    const otherResult = await request("/api/expenses", "POST", admin.cookie, { ...input, shopId: String(shopIds[1]), amount: "30", taxable: false });
    assert.equal(otherResult.status, 201); const other = await otherResult.json(); expenseIds.push(BigInt(other.id));
    const overheadResult = await request("/api/expenses", "POST", admin.cookie, { ...input, shopId: "", companyId: String(company.id), amount: "50", taxable: false });
    assert.equal(overheadResult.status, 201); const overhead = await overheadResult.json(); expenseIds.push(BigInt(overhead.id));
    assert.equal(overhead.vatAmount, "0"); assert.equal(overhead.totalAmount, "50");
    const overheadInput = { ...input, shopId: "", companyId: String(company.id), amount: "50", taxable: false };
    const overheadLink = await request(`/api/expenses/${overhead.id}`, "PATCH", admin.cookie,
      { ...overheadInput, empId: String(employeeIds[0]), vehicleId: String(vehicleIds[0]) });
    assert.equal(overheadLink.status, 200);
    const cleared = await request(`/api/expenses/${overhead.id}`, "PATCH", admin.cookie, { ...overheadInput, empId: "", vehicleId: "" });
    assert.equal(cleared.status, 200); const clearedRow = await cleared.json();
    assert.equal(clearedRow.empId, null); assert.equal(clearedRow.vehicleId, null);
    const overheadOnly = await (await request("/api/expenses?shopId=overhead", "GET", admin.cookie)).json();
    assert.ok(overheadOnly.rows.some((row: { id: string }) => row.id === overhead.id));
    assert.equal((await request(`/api/expenses/${other.id}`, "GET", manager.cookie)).status, 404);
    assert.equal((await request(`/api/expenses/${overhead.id}`, "GET", manager.cookie)).status, 404);
    assert.equal((await request(`/api/expenses/${other.id}`, "PATCH", manager.cookie, input)).status, 403);
    assert.equal((await request(`/api/expenses/${overhead.id}`, "PATCH", manager.cookie, input)).status, 403);
    const visible = await (await request("/api/expenses", "GET", manager.cookie)).json();
    assert.equal(visible.summary, null); assert.deepEqual(visible.rows.map((r: { id: string }) => r.id), [expense.id]);
    assert.doesNotMatch(JSON.stringify(visible), /companyId|basicSalary|allowance/i);
    assert.equal((await request(`/api/expenses/${expense.id}`, "DELETE", manager.cookie)).status, 403);
    assert.equal((await request(`/api/expenses/${expense.id}`, "PATCH", manager.cookie, { action: "LOCK" })).status, 403);
    const forbiddenForm = new FormData(); forbiddenForm.set("expenseId", overhead.id);
    forbiddenForm.set("file", new Blob([new Uint8Array(Buffer.from("%PDF-1.4\n%%EOF\n"))], { type: "application/pdf" }), "test.pdf");
    assert.equal((await fetch(`${base}/api/expenses/upload`, { method: "POST", headers: { Cookie: manager.cookie }, body: forbiddenForm })).status, 403);
    const edited = await request(`/api/expenses/${expense.id}`, "PATCH", manager.cookie, { ...input, amount: "100", basis: "NET" });
    assert.equal(edited.status, 200); assert.equal((await edited.json()).totalAmount, "115");
    const preserved = await prisma.companyExpense.findUniqueOrThrow({ where: { id: BigInt(expense.id) } });
    assert.equal(preserved.empId, employeeIds[0]); assert.equal(preserved.vehicleId, vehicleIds[0]);
    assert.equal((await request(`/api/expenses/${expense.id}`, "PATCH", manager.cookie, { ...input, vehicleId: null })).status, 403);
    assert.equal((await request(`/api/expenses/${expense.id}`, "PATCH", admin.cookie, input)).status, 200);
    const preservedAdmin = await prisma.companyExpense.findUniqueOrThrow({ where: { id: BigInt(expense.id) } });
    assert.equal(preservedAdmin.empId, employeeIds[0]); assert.equal(preservedAdmin.vehicleId, vehicleIds[0]);
    for (const [type, bytes] of [["image/png", await sharp({ create: { width: 20, height: 20, channels: 3, background: "#abcdef" } }).png().toBuffer()], ["application/pdf", Buffer.from("%PDF-1.4\n%%EOF\n")]] as const) {
      const form = new FormData(); form.set("expenseId", expense.id); form.set("file", new Blob([new Uint8Array(bytes)], { type }), type === "application/pdf" ? "test.pdf" : "test.png");
      const result = await fetch(`${base}/api/expenses/upload`, { method: "POST", headers: { Cookie: manager.cookie }, body: form });
      assert.equal(result.status, 200); const updated = await result.json(); uploads.push(updated.receiptUrl);
      const download = await request(updated.receiptUrl, "GET", manager.cookie);
      assert.equal(download.status, 200); assert.equal(download.headers.get("content-type"), type === "application/pdf" ? type : "image/webp");
    }
    assert.equal((await request(uploads[0], "GET", manager.cookie)).status, 404);
    const today = saudiToday(), tomorrow = new Date(today.getTime() + 86400000);
    const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)), nextMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
    for (const scope of ["all", "slot1", "slot2"]) {
      const dashboard = await (await request(`/api/dashboard/admin?scope=${scope}`, "GET", admin.cookie)).json();
      const companyFilter = scope === "all" ? {} : { company: { companySlot: scope === "slot1" ? 1 : 2 } };
      for (const [period, start, end] of [["today", today, tomorrow], ["month", monthStart, nextMonth]] as const) {
        const sum = await prisma.companyExpense.aggregate({ where: { expenseDate: { gte: start, lt: end }, ...companyFilter }, _sum: { totalAmount: true } });
        assert.equal(dashboard.totals[period].expenses, (sum._sum.totalAmount ?? new Prisma.Decimal(0)).toFixed(2));
      }
    }
    assert.equal((await request(`/api/expenses/${expense.id}`, "PATCH", admin.cookie, { action: "LOCK" })).status, 200);
    assert.equal((await request(`/api/expenses/${expense.id}`, "PATCH", manager.cookie, input)).status, 409);
    assert.equal((await request(`/api/expenses/${expense.id}`, "DELETE", admin.cookie)).status, 409);
    const lockedForm = new FormData(); lockedForm.set("expenseId", expense.id);
    lockedForm.set("file", new Blob([new Uint8Array(Buffer.from("%PDF-1.4\n%%EOF\n"))], { type: "application/pdf" }), "test.pdf");
    assert.equal((await fetch(`${base}/api/expenses/upload`, { method: "POST", headers: { Cookie: manager.cookie }, body: lockedForm })).status, 409);
    assert.equal((await request(`/api/expenses/${other.id}`, "DELETE", admin.cookie)).status, 204);
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shopIds[2] } });
    const recentIds: string[] = [];
    for (let i = 0; i < 7; i++) {
      const fixture = await prisma.companyExpense.create({ data: {
        expenseCode: `R${i}${suffix}`, companyId: company.id, shopId: shopIds[i === 6 ? 1 : i % 2 === 0 ? 0 : 2],
        categoryId: category.id, expenseDate: new Date(`2020-01-0${7 - i}T00:00:00Z`),
        createdAt: new Date("2099-01-01T00:00:00Z"), amountExclVat: "100", vatAmount: "15",
        totalAmount: "115", paymentMethod: "CASH", createdBy: admin.user.id,
      } });
      expenseIds.push(fixture.id);
      if (i < 6) recentIds.push(String(fixture.id));
    }
    const recent = await (await request("/api/expenses?recent=1", "GET", manager.cookie)).json();
    assert.equal(recent.summary, null);
    assert.deepEqual(recent.rows.map((row: { id: string }) => row.id), recentIds.reverse().slice(0, 5));
    assert.doesNotMatch(JSON.stringify(recent), /companyId|basicSalary|allowance/i);
    assert.equal((await request(`/api/expenses?recent=1&shopId=${shopIds[1]}`, "GET", manager.cookie)).status, 403);
    const adminRecent = await (await request(`/api/expenses?recent=1&shopId=${shopIds[0]}`, "GET", admin.cookie)).json();
    assert.equal(adminRecent.rows.length, 4);
    assert.equal(adminRecent.rows[0].id, expense.id);
    await prisma.userShopAssignment.delete({ where: { userId_shopId: { userId: manager.user.id, shopId: shopIds[0] } } });
    assert.equal((await request(uploads[1], "GET", manager.cookie)).status, 404);
    assert.ok(await prisma.auditLog.count({ where: { tableName: "company_expenses", recordId: { in: expenseIds }, userId: { in: userIds } } }) >= 6);
  } finally {
    if (userIds.length) await prisma.auditLog.deleteMany({ where: { tableName: "company_expenses", recordId: { in: expenseIds }, userId: { in: userIds } } });
    if (expenseIds.length) await prisma.companyExpense.deleteMany({ where: { id: { in: expenseIds } } });
    for (const url of uploads) await removeImage(url);
    if (userIds.length) await prisma.userShopAssignment.deleteMany({ where: { userId: { in: userIds } } });
    if (vehicleIds.length) await prisma.vehicle.deleteMany({ where: { id: { in: vehicleIds } } });
    if (employeeIds.length) await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
    if (positionId) await prisma.jobPosition.delete({ where: { id: positionId } });
    if (nationalityId) await prisma.nationality.delete({ where: { id: nationalityId } });
    if (shopIds.length) await prisma.shop.deleteMany({ where: { id: { in: shopIds } } });
    if (categoryId) await prisma.expenseCategory.delete({ where: { id: categoryId } });
    if (accountId) await prisma.chartOfAccount.delete({ where: { id: accountId } });
    if (shopCategoryId) await prisma.shopCategory.delete({ where: { id: shopCategoryId } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (companyIds.length) await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
    await prisma.$disconnect();
  }
});
