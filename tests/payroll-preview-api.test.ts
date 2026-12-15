import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";

test("payroll preview and draft are admin-only, scoped and do not deduct advances",
  { skip: !process.env.PAYROLL_TEST_URL }, async () => {
    const base = process.env.PAYROLL_TEST_URL!;
    const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
    const password = `Test-${suffix}!`;
    const passwordHash = await hash(password, 10);
    const ids = { users: [] as bigint[], companies: [] as bigint[], shops: [] as bigint[], employees: [] as bigint[], banks: [] as bigint[],
      leaves: [] as bigint[], advances: [] as bigint[], runs: [] as bigint[], slips: [] as bigint[] };
    const call = (path: string, method: string, cookie = "", data?: object) => fetch(`${base}${path}`, {
      method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
      body: data ? JSON.stringify(data) : undefined, redirect: "manual",
    });
    try {
      const login = async (roleCode: string) => {
        const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
        const user = await prisma.user.create({ data: { username: `P${roleCode}${suffix}`, fullName: "Payroll test", roleId: role.id, passwordHash } });
        ids.users.push(user.id);
        const response = await call("/api/auth/login", "POST", "", { username: user.username, password });
        assert.equal(response.status, 200);
        const cookie = response.headers.get("set-cookie")?.split(";")[0];
        assert.ok(cookie);
        return { user, cookie };
      };
      const admin = await login("FULL_ACCESS_ADMIN");
      const manager = await login("SHOP_MANAGER");
      assert.equal((await call("/api/payroll/options", "GET", "")).status, 401);
      assert.equal((await call("/api/payroll/options", "GET", manager.cookie)).status, 403);
      let company = await prisma.company.findUnique({ where: { companySlot: 1 } });
      if (!company) {
        company = await prisma.company.create({ data: {
          companySlot: 1, companyCode: `P${suffix}`, nameEn: "Payroll test", nameAr: "اختبار",
          vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`, crNumber: `P${suffix}`,
        } });
        ids.companies.push(company.id);
      }
      const [category, nationality, position] = await Promise.all([
        prisma.shopCategory.findFirstOrThrow(), prisma.nationality.findFirstOrThrow(), prisma.jobPosition.findFirstOrThrow(),
      ]);
      const shop = await prisma.shop.create({ data: { companyId: company.id, categoryId: category.id, shopCode: `P${suffix}`,
        nameEn: "Payroll test", nameAr: "اختبار", settlementType: "OWN_STORE" } });
      ids.shops.push(shop.id);
      const employee = await prisma.employee.create({ data: { empCode: `P${suffix}`, shopId: shop.id, nameEn: "Payroll test",
        nameAr: "اختبار", phone: "0501234567", nationalityId: nationality.id, jobPositionId: position.id,
        submittedBy: admin.user.id, approvalStatus: "APPROVED", basicSalary: "6000", housingAllowance: "2000" } });
      ids.employees.push(employee.id);
      const leave = await prisma.employeeLeave.create({ data: { empId: employee.id, shopId: shop.id, leaveDate: new Date("2026-03-10T00:00:00Z"),
        leaveType: "UNPAID", deductionAmount: "100", createdBy: admin.user.id } });
      ids.leaves.push(leave.id);
      const advance = await prisma.salaryAdvance.create({ data: { companyId: company.id, empId: employee.id, shopId: shop.id,
        advanceDate: new Date("2026-03-01T00:00:00Z"), totalAmount: "500", monthlyDeduction: "200", remainingBalance: "500", createdBy: admin.user.id } });
      ids.advances.push(advance.id);
      const entry = { employeeId: String(employee.id), overtimeHours: "10", actualHourlyWage: "33.333333", basicHourlyWage: "25",
        dailyWage: "266.666667", gosiContributionBase: "8000", gosiRatePercent: "10", advanceDeduction: "200", statutoryDeductionArt91: "100", otherDeductions: "0" };
      const body = { companyId: String(company.id), month: "2026-03", confirmCurrentData: true, entries: [entry] };
      assert.equal((await call("/api/payroll/preview", "POST", "", body)).status, 401);
      assert.equal((await call("/api/payroll/preview", "POST", manager.cookie, body)).status, 403);
      assert.equal((await call("/api/payroll/preview", "POST", admin.cookie, { ...body, confirmCurrentData: false })).status, 400);
      const response = await call("/api/payroll/preview", "POST", admin.cookie, body);
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.salaryBasis, "CURRENT_EMPLOYEE_RECORD");
      assert.equal(result.advanceBalanceBasis, "CURRENT_BALANCE");
      assert.equal(result.rows[0].grossSalary, "8458.33");
      assert.equal(result.rows[0].unpaidLeaveDeduction, "100");
      assert.equal(result.rows[0].netSalary, "7258.33");
      assert.equal((await prisma.salaryAdvance.findUniqueOrThrow({ where: { id: advance.id } })).remainingBalance.toFixed(2), "500.00");
      assert.equal(await prisma.salarySlip.count({ where: { empId: employee.id } }), 0);
      assert.equal((await call("/api/payroll/preview", "POST", admin.cookie, { ...body, entries: [entry, entry] })).status, 400);
      assert.equal((await call("/api/payroll/preview", "POST", admin.cookie,
        { ...body, entries: [{ ...entry, advanceDeduction: "501" }] })).status, 400);
      const draftBody = { ...body, payDate: "2026-03-31", previewFingerprint: result.previewFingerprint };
      assert.equal((await call("/api/payroll", "POST", manager.cookie, draftBody)).status, 403);
      assert.equal((await call("/api/payroll", "POST", admin.cookie, { ...draftBody, previewFingerprint: "0".repeat(64) })).status, 409);
      const draft = await call("/api/payroll", "POST", admin.cookie, draftBody);
      assert.equal(draft.status, 201);
      const draftResult = await draft.json();
      ids.runs.push(BigInt(draftResult.id));
      const saved = await prisma.salarySlip.findFirstOrThrow({ where: { payrollRunId: ids.runs[0] } });
      ids.slips.push(saved.id);
      assert.equal(draftResult.status, "DRAFT");
      assert.equal(saved.netSalary.toFixed(2), "7258.33");
      assert.equal(saved.amountInWordsEn, "Saudi riyals: seven thousand two hundred fifty-eight; halalas: thirty-three");
      assert.equal(saved.amountInWordsAr, "ريال سعودي: سبعة آلاف ومائتان وثمانية وخمسون؛ هللة: ثلاثة وثلاثون");
      assert.equal(saved.remainingAdvanceSnapshot.toFixed(2), "300.00");
      assert.equal((await prisma.salaryAdvance.findUniqueOrThrow({ where: { id: advance.id } })).remainingBalance.toFixed(2), "500.00");
      assert.equal(await prisma.auditLog.count({ where: { tableName: "payroll_runs", recordId: ids.runs[0], action: "CREATE" } }), 1);
      assert.equal(await prisma.auditLog.count({ where: { tableName: "salary_slips", recordId: saved.id, action: "CREATE" } }), 1);
      assert.equal((await call("/api/payroll", "POST", admin.cookie, draftBody)).status, 409);
      assert.equal((await call(`/api/payroll/${draftResult.id}`, "GET", manager.cookie)).status, 403);
      assert.equal((await call(`/api/payroll/${draftResult.id}`, "DELETE", manager.cookie)).status, 403);
      const details = await call(`/api/payroll/${draftResult.id}`, "GET", admin.cookie);
      assert.equal(details.status, 200);
      assert.equal((await details.json()).salarySlips[0].netSalary, "7258.33");
      await prisma.payrollRun.update({ where: { id: ids.runs[0] }, data: { status: "APPROVED" } });
      assert.equal((await call(`/api/payroll/${draftResult.id}`, "DELETE", admin.cookie)).status, 409);
      await prisma.payrollRun.update({ where: { id: ids.runs[0] }, data: { status: "DRAFT" } });
      assert.equal((await call(`/api/payroll/${draftResult.id}`, "DELETE", admin.cookie)).status, 200);
      assert.equal(await prisma.auditLog.count({ where: { tableName: "payroll_runs", recordId: ids.runs[0], action: "DELETE" } }), 1);
      assert.equal(await prisma.auditLog.count({ where: { tableName: "salary_slips", recordId: saved.id, action: "DELETE" } }), 1);
      const deletedSlipAudit = await prisma.auditLog.findFirstOrThrow({ where: { tableName: "salary_slips", recordId: saved.id, action: "DELETE" } });
      const deletedValues = deletedSlipAudit.oldValuesJson;
      assert.ok(deletedValues && typeof deletedValues === "object" && !Array.isArray(deletedValues));
      assert.equal(deletedValues.netSalary, "7258.33");
      assert.equal((await prisma.salaryAdvance.findUniqueOrThrow({ where: { id: advance.id } })).remainingBalance.toFixed(2), "500.00");
      const olderAdvance = await prisma.salaryAdvance.create({ data: { companyId: company.id, empId: employee.id, shopId: shop.id,
        advanceDate: new Date("2026-02-25T00:00:00Z"), totalAmount: "75", monthlyDeduction: "75", remainingBalance: "75", createdBy: admin.user.id } });
      ids.advances.push(olderAdvance.id);
      const nextPreview = await (await call("/api/payroll/preview", "POST", admin.cookie, body)).json();
      const nextDraft = await call("/api/payroll", "POST", admin.cookie, { ...draftBody, previewFingerprint: nextPreview.previewFingerprint });
      assert.equal(nextDraft.status, 201);
      const nextResult = await nextDraft.json();
      const nextId = BigInt(nextResult.id);
      ids.runs.push(nextId);
      const nextSlip = await prisma.salarySlip.findFirstOrThrow({ where: { payrollRunId: nextId } });
      ids.slips.push(nextSlip.id);
      const approveUrl = `/api/payroll/${nextId}/approve`;
      const wpsUrl = `/api/payroll/${nextId}/wps`;
      assert.equal((await call(approveUrl, "POST", manager.cookie, { confirmDeductions: true })).status, 403);
      assert.equal((await call(approveUrl, "POST", admin.cookie, { confirmDeductions: false })).status, 400);
      assert.equal((await call(wpsUrl, "POST", manager.cookie, { confirmCurrentBankDetails: true })).status, 403);
      assert.equal((await call(wpsUrl, "POST", admin.cookie, { confirmCurrentBankDetails: true })).status, 409);
      await prisma.payrollRun.update({ where: { id: nextId }, data: { payDate: new Date("2100-03-31T00:00:00Z") } });
      assert.equal((await call(approveUrl, "POST", admin.cookie, { confirmDeductions: true })).status, 409);
      await prisma.payrollRun.update({ where: { id: nextId }, data: { payDate: new Date("2026-03-31T00:00:00Z") } });
      await prisma.employee.update({ where: { id: employee.id }, data: { basicSalary: "6100" } });
      assert.equal((await call(approveUrl, "POST", admin.cookie, { confirmDeductions: true })).status, 409);
      assert.equal((await prisma.salaryAdvance.findUniqueOrThrow({ where: { id: advance.id } })).remainingBalance.toFixed(2), "500.00");
      await prisma.employee.update({ where: { id: employee.id }, data: { basicSalary: "6000" } });
      const conflictingAudit = await prisma.auditLog.create({ data: { userId: admin.user.id, tableName: "salary_advances",
        recordId: advance.id, action: "DEDUCT", newValuesJson: { date: "2026-03-10", amount: "1.00" } } });
      assert.equal((await call(approveUrl, "POST", admin.cookie, { confirmDeductions: true })).status, 409);
      assert.equal((await prisma.salaryAdvance.findUniqueOrThrow({ where: { id: olderAdvance.id } })).remainingBalance.toFixed(2), "75.00");
      assert.equal((await prisma.payrollRun.findUniqueOrThrow({ where: { id: nextId } })).status, "DRAFT");
      await prisma.auditLog.delete({ where: { id: conflictingAudit.id } });
      const approvals = await Promise.all([
        call(approveUrl, "POST", admin.cookie, { confirmDeductions: true }),
        call(approveUrl, "POST", admin.cookie, { confirmDeductions: true }),
      ]);
      assert.deepEqual(approvals.map((item) => item.status).sort(), [200, 409]);
      assert.equal((await prisma.payrollRun.findUniqueOrThrow({ where: { id: nextId } })).status, "APPROVED");
      assert.equal((await prisma.salaryAdvance.findUniqueOrThrow({ where: { id: olderAdvance.id } })).remainingBalance.toFixed(2), "0.00");
      assert.equal((await prisma.salaryAdvance.findUniqueOrThrow({ where: { id: advance.id } })).remainingBalance.toFixed(2), "375.00");
      assert.equal(await prisma.auditLog.count({ where: { tableName: "salary_advances", recordId: { in: [advance.id, olderAdvance.id] }, action: "DEDUCT" } }), 2);
      assert.equal(await prisma.auditLog.count({ where: { tableName: "payroll_runs", recordId: nextId, action: "APPROVE" } }), 1);
      assert.equal((await call(`/api/payroll/${nextId}`, "DELETE", admin.cookie)).status, 409);
      const missingBank = await call(wpsUrl, "POST", admin.cookie, { confirmCurrentBankDetails: true });
      assert.equal(missingBank.status, 409);
      assert.equal((await missingBank.json()).error, "INCOMPLETE_BANK_DETAILS");
      const bank = await prisma.bank.create({ data: { nameEn: `Payroll bank ${suffix}`, nameAr: "بنك اختبار", wpsBankCode: "80" } });
      ids.banks.push(bank.id);
      await prisma.employee.update({ where: { id: employee.id }, data: { bankId: bank.id,
        nationalIdNo: String(randomInt(1000000000, 2000000000)), bankIban: "SA0380000000608010167519" } });
      assert.equal((await call(wpsUrl, "POST", admin.cookie, { confirmCurrentBankDetails: false })).status, 400);
      const wps = await call(wpsUrl, "POST", admin.cookie, { confirmCurrentBankDetails: true });
      assert.equal(wps.status, 200);
      const wpsData = await wps.json();
      assert.equal(wpsData.salarySlips[0].netSalary, "7258.33");
      assert.equal(wpsData.salarySlips[0].employee.bank.wpsBankCode, "80");
      assert.equal(wpsData.salarySlips[0].employee.bankIban, "SA0380000000608010167519");
      await prisma.employee.createMany({ data: Array.from({ length: 500 }, (_, index) => ({
        empCode: `B${suffix}${index}`, shopId: shop.id, nameEn: "Batch test", nameAr: "اختبار",
        phone: "0501234567", nationalityId: nationality.id, jobPositionId: position.id,
        submittedBy: admin.user.id, approvalStatus: "APPROVED", basicSalary: "1000",
      })) });
      const batch = await prisma.employee.findMany({ where: { empCode: { startsWith: `B${suffix}` } }, select: { id: true } });
      ids.employees.push(...batch.map((item) => item.id));
      const batchBody = {
        ...body, month: "2026-04", payDate: "2026-04-30", entries: batch.map((item) => ({ ...entry, employeeId: String(item.id), overtimeHours: "0",
          actualHourlyWage: "0", basicHourlyWage: "0", dailyWage: "0", gosiContributionBase: "0", gosiRatePercent: "0",
          advanceDeduction: "0", statutoryDeductionArt91: "0", otherDeductions: "0" })),
      };
      const batchResponse = await call("/api/payroll/preview", "POST", admin.cookie, batchBody);
      assert.equal(batchResponse.status, 200);
      const batchPreview = await batchResponse.json();
      assert.equal(batchPreview.rows.length, 500);
      const batchDraft = await call("/api/payroll", "POST", admin.cookie, { ...batchBody, previewFingerprint: batchPreview.previewFingerprint });
      assert.equal(batchDraft.status, 201);
      const batchResult = await batchDraft.json();
      ids.runs.push(BigInt(batchResult.id));
      const batchSlips = await prisma.salarySlip.findMany({ where: { payrollRunId: BigInt(batchResult.id) }, select: { id: true } });
      ids.slips.push(...batchSlips.map((slip) => slip.id));
      assert.equal(batchSlips.length, 500);
      assert.equal((await call(`/api/payroll/${batchResult.id}/approve`, "POST", admin.cookie, { confirmDeductions: true })).status, 200);
    } finally {
      // Approved payroll runs, their salary slips and GL journals are immutable by design (payroll_runs_approved_guard /
      // salary_slips_approved_guard), so they are never deleted here. Rows they still reference (employees, shop, company,
      // users) may then fail FK deletion; that is expected and only logged, which is why this test needs a disposable DB.
      const approvedRuns = new Set((await prisma.payrollRun.findMany({ where: { id: { in: ids.runs }, status: "APPROVED" },
        select: { id: true } })).map((run) => run.id));
      const draftRuns = ids.runs.filter((id) => !approvedRuns.has(id));
      const cleanup = async (label: string, step: () => Promise<unknown>) => {
        try { await step(); } catch (error) {
          if (!approvedRuns.size) throw error;
          console.warn(`payroll test cleanup kept ${label} (referenced by approved payroll): ${error instanceof Error ? error.message.split("\n").pop() : error}`);
        }
      };
      await prisma.auditLog.deleteMany({ where: { OR: [
        { tableName: "payroll_runs", recordId: { in: ids.runs } },
        { tableName: "salary_slips", recordId: { in: ids.slips } },
        { tableName: "salary_advances", recordId: { in: ids.advances } },
      ] } });
      await prisma.salarySlip.deleteMany({ where: { payrollRunId: { in: draftRuns } } });
      await prisma.payrollRun.deleteMany({ where: { id: { in: draftRuns } } });
      await cleanup("leaves", () => prisma.employeeLeave.deleteMany({ where: { id: { in: ids.leaves } } }));
      await cleanup("advances", () => prisma.salaryAdvance.deleteMany({ where: { id: { in: ids.advances } } }));
      await cleanup("employees", () => prisma.employee.deleteMany({ where: { id: { in: ids.employees } } }));
      await cleanup("banks", () => prisma.bank.deleteMany({ where: { id: { in: ids.banks } } }));
      await cleanup("shops", () => prisma.shop.deleteMany({ where: { id: { in: ids.shops } } }));
      await cleanup("companies", () => prisma.company.deleteMany({ where: { id: { in: ids.companies } } }));
      await cleanup("users", () => prisma.user.deleteMany({ where: { id: { in: ids.users } } }));
    }
  });
