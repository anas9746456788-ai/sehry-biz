import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";

test("500 assigned staff stay salary-free for managers and complete a payroll draft batch", {
  skip: !process.env.STAFF_LOAD_TEST_URL,
}, async () => {
  const base = process.env.STAFF_LOAD_TEST_URL!;
  const token = randomUUID().replaceAll("-", "").slice(0, 10);
  const password = `Load-${token}-test!`;
  const passwordHash = await hash(password, 10);
  const userIds: bigint[] = [], employeeIds: bigint[] = [], shopIds: bigint[] = [];
  let runId: bigint | undefined;
  let payrollMonth: Date | undefined;
  const call = (path: string, method = "GET", cookie = "", data?: object) => fetch(`${base}${path}`, {
    method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined,
    redirect: "manual",
  });

  try {
    const [company, category, nationality, position] = await Promise.all([
      prisma.company.findFirstOrThrow({ orderBy: { companySlot: "asc" } }),
      prisma.shopCategory.findFirstOrThrow(),
      prisma.nationality.findFirstOrThrow(),
      prisma.jobPosition.findFirstOrThrow(),
    ]);
    const [adminRole, managerRole] = await Promise.all([
      prisma.role.findUniqueOrThrow({ where: { roleCode: "FULL_ACCESS_ADMIN" } }),
      prisma.role.findUniqueOrThrow({ where: { roleCode: "SHOP_MANAGER" } }),
    ]);
    const admin = await prisma.user.create({ data: {
      username: `load-admin-${token}`, fullName: "Temporary load administrator", roleId: adminRole.id, passwordHash,
    } });
    const manager = await prisma.user.create({ data: {
      username: `load-manager-${token}`, fullName: "Temporary load manager", roleId: managerRole.id, passwordHash,
    } });
    userIds.push(admin.id, manager.id);

    const shop = await prisma.shop.create({ data: {
      shopCode: `LOAD-${token}`, companyId: company.id, categoryId: category.id,
      nameEn: `Load test ${token}`, nameAr: `اختبار ${token}`, settlementType: "OWN_STORE",
    } });
    shopIds.push(shop.id);
    await prisma.userShopAssignment.create({ data: { userId: manager.id, shopId: shop.id } });

    await prisma.employee.createMany({ data: Array.from({ length: 500 }, (_, index) => ({
      empCode: `L${token}${String(index).padStart(4, "0")}`,
      shopId: shop.id,
      nameEn: `Load ${token} ${index}`,
      nameAr: `اختبار ${token} ${index}`,
      nationalityId: nationality.id,
      jobPositionId: position.id,
      phone: "0500000000",
      submittedBy: admin.id,
      approvalStatus: "APPROVED",
      employmentStatus: "ACTIVE",
      basicSalary: "3000.00",
      housingAllowance: "500.00",
      transportAllowance: "300.00",
      otherAllowances: "100.00",
      gosiApplicable: true,
    })) });
    const employees = await prisma.employee.findMany({
      where: { empCode: { startsWith: `L${token}` } },
      select: { id: true },
      orderBy: { id: "asc" },
    });
    assert.equal(employees.length, 500);
    employeeIds.push(...employees.map((employee) => employee.id));

    const login = async (username: string) => {
      const response = await call("/api/auth/login", "POST", "", { username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return cookie;
    };
    const adminCookie = await login(admin.username);
    const managerCookie = await login(manager.username);
    const serialized = (value: unknown) => JSON.stringify(value);
    const hasSalaryKeys = (value: unknown) =>
      /basicSalary|housingAllowance|transportAllowance|otherAllowances|gosiApplicable|grossSalary|netSalary/i.test(serialized(value));

    const startedAt = performance.now();
    const lists = await Promise.all(Array.from({ length: 5 }, () =>
      call(`/api/employees?search=${encodeURIComponent(token)}`, "GET", managerCookie)));
    const listDurationMs = performance.now() - startedAt;
    for (const response of lists) {
      assert.equal(response.status, 200);
      const rows = await response.json();
      assert.equal(rows.length, 500);
      assert.equal(hasSalaryKeys(rows), false);
    }

    for (const path of ["/payroll", "/reports", "/accounting", "/staff-ledger", "/employee-labels", "/employee-id-cards"]) {
      const restrictedPage = await call(path, "GET", managerCookie);
      assert.equal(restrictedPage.status, 307, `${path} must redirect a Shop Manager`);
      assert.equal(new URL(restrictedPage.headers.get("location")!, base).pathname, "/");
    }
    assert.equal((await call("/api/payroll/options", "GET", managerCookie)).status, 403);

    let year = 2000 + Number.parseInt(token.slice(0, 4), 16) % 200;
    let payrollMonthFound = false;
    for (let attempts = 0; attempts < 200; attempts += 1) {
      payrollMonth = new Date(Date.UTC(year, 11, 1));
      if (!await prisma.payrollRun.findFirst({ where: { companyId: company.id, payMonth: payrollMonth }, select: { id: true } })) {
        payrollMonthFound = true;
        break;
      }
      year = 2000 + ((year - 1999) % 200);
    }
    if (!payrollMonthFound) throw new Error("No available payroll month for load test.");
    const month = `${year}-12`;
    const payDate = `${year}-12-31`;
    const entries = employees.map(({ id }) => ({
      employeeId: id.toString(),
      overtimeHours: "0",
      actualHourlyWage: "0",
      basicHourlyWage: "0",
      dailyWage: "0",
      gosiContributionBase: "0",
      gosiRatePercent: "0",
      advanceDeduction: "0",
      statutoryDeductionArt91: "0",
      otherDeductions: "0",
    }));
    const previewResponse = await call("/api/payroll/preview", "POST", adminCookie, {
      companyId: company.id.toString(),
      month,
      confirmCurrentData: true,
      entries,
    });
    assert.equal(previewResponse.status, 200, await previewResponse.clone().text());
    const preview = await previewResponse.json();
    assert.equal(preview.rows.length, 500);

    const draftResponse = await call("/api/payroll", "POST", adminCookie, {
      companyId: company.id.toString(),
      month,
      payDate,
      confirmCurrentData: true,
      entries,
      previewFingerprint: preview.previewFingerprint,
    });
    assert.equal(draftResponse.status, 201);
    const draft = await draftResponse.json();
    runId = BigInt(draft.id);
    assert.equal(draft.status, "DRAFT");
    assert.equal(draft.employeeCount, 500);
    assert.equal(await prisma.salarySlip.count({ where: { payrollRunId: runId } }), 500);
    assert.equal((await call(`/api/payroll/${draft.id}`, "GET", managerCookie)).status, 403);
    assert.equal((await call(`/api/payroll/${draft.id}`, "DELETE", managerCookie)).status, 403);
    assert.equal((await call(`/api/payroll/${draft.id}`, "DELETE", adminCookie)).status, 200);
    runId = undefined;

    console.info(`500-staff list x5: ${listDurationMs.toFixed(0)} ms; payroll preview and draft passed.`);
  } finally {
    if (!runId && userIds.length && payrollMonth) {
      const createdRun = await prisma.payrollRun.findFirst({
        where: { preparedBy: userIds[0], payMonth: payrollMonth },
        select: { id: true },
      });
      if (createdRun) runId = createdRun.id;
    }
    if (userIds.length) {
      await prisma.auditLog.deleteMany({
        where: { userId: { in: userIds }, tableName: { in: ["payroll_runs", "salary_slips"] } },
      });
    }
    if (runId) {
      await prisma.salarySlip.deleteMany({ where: { payrollRunId: runId } });
      await prisma.payrollRun.deleteMany({ where: { id: runId, status: "DRAFT" } });
    }
    if (userIds.length) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: userIds }, tableName: "employees", recordId: { in: employeeIds } } });
      await prisma.employee.deleteMany({
        where: { submittedBy: { in: userIds }, ...(shopIds.length ? { shopId: { in: shopIds } } : {}) },
      });
    }
    if (userIds.length) {
      if (shopIds.length) {
        await prisma.userShopAssignment.deleteMany({ where: { userId: { in: userIds }, shopId: { in: shopIds } } });
        await prisma.shop.deleteMany({ where: { id: { in: shopIds }, shopCode: `LOAD-${token}` } });
      }
      await prisma.user.deleteMany({ where: { id: { in: userIds }, username: { contains: token } } });
    }
    await prisma.$disconnect();
  }
});
