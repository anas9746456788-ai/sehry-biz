import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import sharp from "sharp";
import { prisma } from "../lib/prisma";
import { removeImage } from "../lib/storage";
import { emptyPassportAddress, parsePassportAddress, serializePassportAddress } from "../lib/passport-address";

test("employee APIs enforce manager shop scope and never expose salary fields", { skip: !process.env.EMPLOYEE_TEST_URL }, async () => {
  const base = process.env.EMPLOYEE_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`;
  const passwordHash = await hash(password, 10);
  const users: bigint[] = [], shops: bigint[] = [], employees: bigint[] = [], images: string[] = [];
  let positionId: bigint | undefined;
  let companyId: bigint | undefined, categoryId: bigint | undefined, nationalityId: bigint | undefined;
  const roles: bigint[] = [];
  const call = (path: string, method = "GET", cookie = "", data?: object) => fetch(`${base}${path}`, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined, redirect: "manual",
  });
  const safe = (value: unknown) => assert.doesNotMatch(JSON.stringify(value), /basicSalary|housingAllowance|transportAllowance|otherAllowances|gosiApplicable|grossSalary/i);
  try {
    let company = await prisma.company.findFirst();
    if (!company) {
      company = await prisma.company.create({ data: { companySlot: 1, companyCode: `T${suffix}`, nameEn: "Temporary", nameAr: "مؤقت",
        vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`, crNumber: `T${suffix}` } });
      companyId = company.id;
    }
    let category = await prisma.shopCategory.findFirst();
    if (!category) { category = await prisma.shopCategory.create({ data: { nameEn: `Test ${suffix}`, nameAr: "اختبار" } }); categoryId = category.id; }
    let nationality = await prisma.nationality.findFirst();
    if (!nationality) { nationality = await prisma.nationality.create({ data: { nameEn: `Test ${suffix}`, nameAr: "اختبار" } }); nationalityId = nationality.id; }
    const position = await prisma.jobPosition.create({ data: { nameEn: `Test ${suffix}`, nameAr: "اختبار" } });
    positionId = position.id;
    async function login(roleCode: string) {
      let role = await prisma.role.findFirst({ where: { roleCode } });
      if (!role) { role = await prisma.role.create({ data: { roleCode, roleNameEn: roleCode, roleNameAr: "اختبار" } }); roles.push(role.id); }
      const user = await prisma.user.create({ data: { username: `test-${roleCode}-${suffix}`, fullName: "Temporary", roleId: role.id, passwordHash } });
      users.push(user.id);
      const response = await call("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return { user, cookie };
    }
    const admin = await login("FULL_ACCESS_ADMIN"), manager = await login("SHOP_MANAGER");
    for (let n = 0; n < 2; n++) {
      const shop = await prisma.shop.create({ data: { shopCode: `T${n}${suffix}`, companyId: company.id, categoryId: category.id,
        nameEn: "Temporary", nameAr: "مؤقت", settlementType: "OWN_STORE" } });
      shops.push(shop.id);
    }
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shops[0] } });
    const address = { ...emptyPassportAddress(), house: "Flat 12", country: "India", emergencyPhone: "911234" };
    const payload = { shopId: String(shops[0]), nationalityId: String(nationality.id), jobPositionId: String(position.id),
      nameEn: "Test employee", nameAr: "موظف اختبار", phoneCode: "+966", phone: "0500000000",
      isExternal: false, extEmployerName: "Ignore", extEmployerPhone: "Ignore", careOfDetails: "Care",
      contractType: "FIXED_TERM", nationalIdNo: String(randomInt(1000000000, 2147483647)), passportAddress: serializePassportAddress(address), passportZipCode: "123456",
      empCode: "EMP-999999" };
    assert.equal((await call("/employees", "GET", manager.cookie)).status, 307);
    assert.equal((await call("/api/employees", "POST", manager.cookie, { ...payload, shopId: String(shops[1]) })).status, 403);
    assert.equal((await call("/api/employees", "POST", manager.cookie, { ...payload, isExternal: true, extEmployerName: "", extEmployerPhone: "" })).status, 400);
    assert.equal((await call("/api/employees", "POST", manager.cookie, { ...payload, bankIban: "SA123" })).status, 403);
    assert.equal((await call("/api/employees", "POST", manager.cookie, { ...payload, basicSalary: "999999", gosiApplicable: true })).status, 403);
    const preview = await call("/api/employees/preview-code", "GET", manager.cookie);
    assert.equal(preview.status, 200); safe(await preview.json());
    for (const invalid of [{ phone: "050123456" }, { phone: "05012345a7" }, { nationalIdNo: "123" },
      { isExternal: true, extEmployerName: "Test", extEmployerPhone: "123" },
      { passportAddress: serializePassportAddress({ ...address, emergencyPhone: "+911234" }) }]) {
      assert.equal((await call("/api/employees", "POST", manager.cookie, { ...payload, ...invalid })).status, 400);
    }
    const created = await call("/api/employees", "POST", manager.cookie, payload);
    assert.equal(created.status, 201);
    const employee = await created.json();
    employees.push(BigInt(employee.id)); safe(employee);
    assert.match(employee.empCode, /^EMP-\d{4,16}$/); assert.notEqual(employee.empCode, payload.empCode);
    assert.deepEqual(parsePassportAddress(employee.passportAddress), address);
    assert.equal(employee.passportZipCode, "123456");
    assert.equal(employee.approvalStatus, "PENDING_ADMIN_APPROVAL");
    assert.equal(employee.extEmployerName, null);
    assert.equal(employee.careOfDetails, null);
    const stored = await prisma.employee.findUniqueOrThrow({ where: { id: BigInt(employee.id) } });
    for (const value of [stored.basicSalary, stored.housingAllowance, stored.transportAllowance, stored.otherAllowances]) assert.equal(value.toString(), "0");
    assert.equal(stored.gosiApplicable, false);
    assert.equal((await call("/api/employees", "POST", manager.cookie, payload)).status, 409);
    for (const path of ["/api/employees", `/api/employees/${employee.id}`]) {
      const result = await call(path, "GET", manager.cookie);
      assert.equal(result.status, 200); safe(await result.json());
    }
    const forbidden = await prisma.employee.create({ data: { empCode: `T${suffix}`, shopId: shops[1], nationalityId: nationality.id,
      jobPositionId: position.id, nameEn: "Other", nameAr: "آخر", phone: "0", submittedBy: admin.user.id } });
    employees.push(forbidden.id);
    assert.equal((await call(`/api/employees/${forbidden.id}`, "GET", manager.cookie)).status, 403);
    const salary = { basicSalary: "1000.25", housingAllowance: "200.20", transportAllowance: "50.05", otherAllowances: "0.50", gosiApplicable: true };
    for (const action of ["approve", "reject", "salary"]) {
      const method = action === "salary" ? "PATCH" : "POST";
      assert.equal((await call(`/api/employees/${employee.id}/${action}`, method, manager.cookie,
        action === "reject" ? { rejectionReason: "No" } : salary)).status, 403);
    }
    assert.equal((await call(`/api/employees/${employee.id}/approve`, "POST", admin.cookie, { ...salary, basicSalary: "-1" })).status, 400);
    assert.equal((await call(`/api/employees/${employee.id}/approve`, "POST", admin.cookie, { ...salary, basicSalary: "0.001" })).status, 400);
    assert.equal((await call(`/api/employees/${forbidden.id}/reject`, "POST", admin.cookie, { rejectionReason: "  " })).status, 400);
    assert.equal((await call(`/api/employees/${employee.id}/salary`, "PATCH", admin.cookie, salary)).status, 409);
    assert.equal((await call(`/api/employees/${employee.id}`, "PATCH", manager.cookie, { shopId: String(shops[1]) })).status, 403);
    assert.equal((await call(`/api/employees/${employee.id}`, "PATCH", manager.cookie, { basicSalary: "1", approvalStatus: "APPROVED" })).status, 403);
    const patch = await call(`/api/employees/${employee.id}`, "PATCH", manager.cookie, { careOfPhone: "123", empCode: "EMP-999999" });
    assert.equal(patch.status, 200); const patched = await patch.json(); safe(patched); assert.equal(patched.empCode, employee.empCode); assert.equal(patched.careOfPhone, null);
    assert.equal((await call(`/api/employees/${employee.id}`, "PATCH", manager.cookie, { phone: "123" })).status, 400);
    assert.equal((await call(`/api/employees/${employee.id}`, "PATCH", manager.cookie, { nationalIdNo: "123" })).status, 400);
    const raw = await sharp({ create: { width: 700, height: 900, channels: 3, background: "#819abc" } }).webp().toBuffer();
    const data = new FormData();
    data.append("employeeId", employee.id); data.append("field", "photoUrl");
    data.append("file", new Blob([new Uint8Array(raw)], { type: "image/webp" }), "photo.webp");
    const upload = await fetch(`${base}/api/employees/upload-doc`, { method: "POST", headers: { Cookie: manager.cookie }, body: data });
    assert.equal(upload.status, 200);
    const uploaded = await upload.json(); safe(uploaded); images.push(uploaded.photoUrl);
    const image = await call(uploaded.photoUrl, "GET", manager.cookie);
    assert.equal(image.status, 200);
    const metadata = await sharp(Buffer.from(await image.arrayBuffer())).metadata();
    assert.equal(metadata.width, 700); assert.equal(metadata.height, 900);
    assert.equal((await call("/api/employees/upload-doc", "DELETE", manager.cookie, { employeeId: String(forbidden.id), field: "photoUrl" })).status, 403);
    const deletion = await call("/api/employees/upload-doc", "DELETE", manager.cookie, { employeeId: employee.id, field: "photoUrl" });
    assert.equal(deletion.status, 200); safe(await deletion.json());
    assert.equal((await call(uploaded.photoUrl, "GET", manager.cookie)).status, 404);
    const approved = await call(`/api/employees/${employee.id}/approve`, "POST", admin.cookie, salary);
    assert.equal(approved.status, 200);
    const adminDossier = await call(`/api/employees/${employee.id}`, "GET", admin.cookie);
    assert.equal(adminDossier.status, 200);
    const dossier = await adminDossier.json();
    assert.equal(dossier.grossSalary, "1251.00");
    assert.equal(dossier.nationality.nameEn, nationality.nameEn);
    assert.equal(dossier.jobPosition.nameEn, position.nameEn);
    assert.equal(dossier.submitterName, manager.user.fullName);
    assert.equal(dossier.approverName, admin.user.fullName);
    assert.equal(dossier.shop.company.companySlot, company.companySlot);
    const profile = await call(`/api/employees/${employee.id}/profile`, "GET", admin.cookie);
    assert.equal(profile.status, 200);
    assert.equal((await profile.json()).employee.grossSalary, "1251.00");
    assert.equal((await call(`/api/employees/${employee.id}/profile`, "GET", manager.cookie)).status, 403);
    const managerDossier = await call(`/api/employees/${employee.id}`, "GET", manager.cookie);
    assert.equal(managerDossier.status, 200);
    const managerData = await managerDossier.json(); safe(managerData);
    assert.deepEqual(parsePassportAddress(managerData.passportAddress), address);
    assert.equal(managerData.passportZipCode, "123456");
    const updatedSalary = { ...salary, basicSalary: "1100.25", gosiApplicable: false };
    assert.equal((await call(`/api/employees/${employee.id}/salary`, "PATCH", admin.cookie, updatedSalary)).status, 200);
    assert.equal((await (await call(`/api/employees/${employee.id}`, "GET", admin.cookie)).json()).grossSalary, "1351.00");
    assert.equal((await call(`/api/employees/${forbidden.id}/reject`, "POST", admin.cookie, { rejectionReason: "Incomplete documents" })).status, 200);
    const rejected = await prisma.employee.findUniqueOrThrow({ where: { id: forbidden.id }, select: { approvalStatus: true, rejectionReason: true, approvedBy: true, approvedAt: true } });
    assert.equal(rejected.approvalStatus, "REJECTED"); assert.equal(rejected.rejectionReason, "Incomplete documents");
    assert.equal(rejected.approvedBy, admin.user.id); assert.ok(rejected.approvedAt);
    assert.equal((await call(`/api/employees/${forbidden.id}/approve`, "POST", admin.cookie, salary)).status, 409);
    const logs = await prisma.auditLog.findMany({ where: { tableName: "employees", recordId: { in: employees }, userId: admin.user.id }, orderBy: { id: "asc" } });
    assert.deepEqual(logs.map((log) => log.action), ["EMPLOYEE_APPROVED", "SALARY_UPDATED", "EMPLOYEE_REJECTED"]);
    assert.equal((logs[1].oldValuesJson as { basicSalary: string }).basicSalary, "1000.25");
    assert.equal((logs[1].newValuesJson as { basicSalary: string }).basicSalary, "1100.25");
    const competing = await prisma.employee.create({ data: { empCode: `R${suffix}`, shopId: shops[0], nationalityId: nationality.id,
      jobPositionId: position.id, nameEn: "Concurrent", nameAr: "اختبار", phone: "0", submittedBy: manager.user.id } });
    employees.push(competing.id);
    const race = await Promise.all([
      call(`/api/employees/${competing.id}/approve`, "POST", admin.cookie, salary),
      call(`/api/employees/${competing.id}/reject`, "POST", admin.cookie, { rejectionReason: "Review" }),
    ]);
    assert.deepEqual(race.map((response) => response.status).sort(), [200, 409]);
    assert.equal(await prisma.auditLog.count({ where: { tableName: "employees", recordId: competing.id, userId: admin.user.id } }), 1);
    assert.equal((await call(`/api/employees/${employee.id}`, "PATCH", manager.cookie, { phone: "1" })).status, 403);
    const retry = new FormData(); retry.append("employeeId", employee.id); retry.append("field", "photoUrl");
    retry.append("file", new Blob([new Uint8Array(raw)], { type: "image/webp" }), "photo.webp");
    assert.equal((await fetch(`${base}/api/employees/upload-doc`, { method: "POST", headers: { Cookie: manager.cookie }, body: retry })).status, 403);
    assert.equal((await call("/api/employees/upload-doc", "DELETE", manager.cookie, { employeeId: employee.id, field: "photoUrl" })).status, 403);
    await prisma.userShopAssignment.deleteMany({ where: { userId: manager.user.id, shopId: shops[0] } });
    assert.equal((await call(uploaded.photoUrl, "GET", manager.cookie)).status, 404);
  } finally {
    if (employees.length && users.length) await prisma.auditLog.deleteMany({ where: { tableName: "employees", recordId: { in: employees }, userId: { in: users } } });
    if (shops.length) await prisma.employee.deleteMany({ where: { shopId: { in: shops }, submittedBy: { in: users } } });
    for (const url of images) await removeImage(url);
    if (users.length) await prisma.userShopAssignment.deleteMany({ where: { userId: { in: users } } });
    for (const id of shops) await prisma.shop.delete({ where: { id } });
    if (positionId) await prisma.jobPosition.delete({ where: { id: positionId } });
    for (const id of users) await prisma.user.delete({ where: { id } });
    for (const id of roles) await prisma.role.delete({ where: { id } });
    if (categoryId) await prisma.shopCategory.delete({ where: { id: categoryId } });
    if (nationalityId) await prisma.nationality.delete({ where: { id: nationalityId } });
    if (companyId) await prisma.company.delete({ where: { id: companyId } });
    await prisma.$disconnect();
  }
});

test("manager submissions require admin approval without exposing financial fields", { skip: !process.env.EMPLOYEE_APPROVAL_TEST_URL }, async () => {
  const base = process.env.EMPLOYEE_APPROVAL_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Approval-${suffix}!`;
  const passwordHash = await hash(password, 10);
  const userIds: bigint[] = [], employeeIds: bigint[] = [];
  const call = (path: string, method = "GET", cookie = "", data?: object) => fetch(`${base}${path}`, {
    method, redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  try {
    const [shop, nationality, position] = await Promise.all([
      prisma.shop.findFirstOrThrow({ where: { status: "ACTIVE" } }),
      prisma.nationality.findFirstOrThrow(), prisma.jobPosition.findFirstOrThrow(),
    ]);
    async function login(roleCode: string) {
      const role = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const user = await prisma.user.create({ data: { username: `staff-test-${roleCode}-${suffix}`, fullName: "Staff approval test", roleId: role.id, passwordHash } });
      userIds.push(user.id);
      const response = await call("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return { user, cookie };
    }
    const admin = await login("FULL_ACCESS_ADMIN"), accountant = await login("ACCOUNTANT"), manager = await login("SHOP_MANAGER");
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shop.id } });
    const before = await (await call("/api/approvals", "GET", admin.cookie)).json() as { kpis: { pendingStaff: number } };
    const payload = { shopId: String(shop.id), nationalityId: String(nationality.id), jobPositionId: String(position.id),
      nameEn: `Staff ${suffix}`, nameAr: "موظف اختبار", phoneCode: "+966", phone: "0500000000", isExternal: false, contractType: "FIXED_TERM" };
    assert.equal((await call("/api/employees", "POST", manager.cookie, { ...payload, bankIban: "SA0000000000000000000000" })).status, 403);
    const created = await call("/api/employees", "POST", manager.cookie, payload);
    assert.equal(created.status, 201);
    const employee = await created.json() as { id: string; approvalStatus: string; employmentStatus: string };
    employeeIds.push(BigInt(employee.id));
    assert.equal(employee.approvalStatus, "PENDING_ADMIN_APPROVAL");
    assert.equal(employee.employmentStatus, "INACTIVE");
    assert.doesNotMatch(JSON.stringify(employee), /salary|allowance|iban|gosi|bankId|bankShortCode/i);
    const salaryMessage = { messageEn: "Salary is required. Enter a valid Basic Salary greater than 0 before approving this employee.",
      messageAr: "الراتب الأساسي مطلوب. يرجى إدخال راتب أساسي صحيح أكبر من صفر قبل اعتماد الموظف." };
    const transfer = await call(`/api/employees/${employee.id}/transfers`, "POST", admin.cookie, { newStatus: "ACTIVE", effectiveDate: "2026-01-02" });
    assert.equal(transfer.status, 400);
    const transferBody = await transfer.json() as { messageEn: string; messageAr: string };
    assert.deepEqual({ messageEn: transferBody.messageEn, messageAr: transferBody.messageAr }, salaryMessage);
    assert.equal((await call(`/api/employees/${employee.id}/transfers`, "POST", manager.cookie, { newStatus: "ACTIVE", effectiveDate: "2026-01-02" })).status, 403);
    const pending = await (await call("/api/approvals", "GET", admin.cookie)).json() as { kpis: { pendingStaff: number } };
    assert.equal(pending.kpis.pendingStaff, before.kpis.pendingStaff + 1);
    const payroll = await (await call("/api/payroll/options", "GET", accountant.cookie)).json() as { employees: { id: string }[] };
    assert.ok(!payroll.employees.some((entry) => entry.id === employee.id));
    const salary = { basicSalary: "1000", housingAllowance: "200", transportAllowance: "100", otherAllowances: "0", gosiApplicable: true, joiningDate: "2026-01-02", bankIban: "SA0380000000608010167519", isSaudiNational: true, gosiExcluded: false };
    for (const cookie of [accountant.cookie, manager.cookie]) {
      assert.equal((await call(`/api/employees/${employee.id}/approve`, "POST", cookie, salary)).status, 403);
      assert.equal((await call(`/api/employees/${employee.id}/reject`, "POST", cookie, { rejectionReason: "Test" })).status, 403);
    }
    for (const basicSalary of [undefined, null, "", "0", "0.00", 0, "-500", -500, "Infinity", "NaN"]) {
      const response = await call(`/api/employees/${employee.id}/approve`, "POST", admin.cookie, { ...salary, basicSalary });
      assert.equal(response.status, 400, `basicSalary=${String(basicSalary)}`);
      const body = await response.json() as { messageEn: string; messageAr: string };
      assert.deepEqual({ messageEn: body.messageEn, messageAr: body.messageAr }, salaryMessage);
      const unchanged = await prisma.employee.findUniqueOrThrow({ where: { id: BigInt(employee.id) } });
      assert.equal(unchanged.approvalStatus, "PENDING_ADMIN_APPROVAL");
      assert.equal(unchanged.employmentStatus, "INACTIVE");
      assert.equal(unchanged.basicSalary.toString(), "0");
    }
    for (const patch of [{ approvalStatus: "APPROVED" }, { employmentStatus: "ACTIVE" }, { approvalStatus: "APPROVED", basicSalary: "0" }]) {
      const response = await call(`/api/employees/${employee.id}`, "PATCH", admin.cookie, patch);
      assert.equal(response.status, 400);
      const body = await response.json() as { messageEn: string; messageAr: string };
      assert.deepEqual({ messageEn: body.messageEn, messageAr: body.messageAr }, salaryMessage);
    }
    assert.equal((await call(`/api/employees/${employee.id}`, "PATCH", admin.cookie, { approvalStatus: "APPROVED", basicSalary: "1000" })).status, 409);
    assert.equal((await call(`/api/employees/${employee.id}/approve`, "POST", admin.cookie, { ...salary, housingAllowance: "-1" })).status, 400);
    assert.equal(await prisma.auditLog.count({ where: { tableName: "employees", recordId: BigInt(employee.id), userId: admin.user.id } }), 0);
    const approved = await call(`/api/employees/${employee.id}/approve`, "POST", admin.cookie, salary);
    assert.equal(approved.status, 200);
    const result = await approved.json() as { approvalStatus: string; employmentStatus: string };
    assert.equal(result.approvalStatus, "APPROVED");
    assert.equal(result.employmentStatus, "ACTIVE");
    const approvedEmployee = await prisma.employee.findUniqueOrThrow({ where: { id: BigInt(employee.id) } });
    assert.equal(approvedEmployee.basicSalary.toFixed(2), "1000.00");
    assert.equal(approvedEmployee.joiningDate?.toISOString().slice(0, 10), "2026-01-02");
    assert.equal(approvedEmployee.bankIban, salary.bankIban);
    assert.equal(approvedEmployee.isSaudiNational, true);
    const after = await (await call("/api/approvals", "GET", admin.cookie)).json() as { kpis: { pendingStaff: number } };
    assert.equal(after.kpis.pendingStaff, before.kpis.pendingStaff);
    const next = await call("/api/employees", "POST", manager.cookie, { ...payload, nameEn: `Rejected ${suffix}` });
    assert.equal(next.status, 201);
    const rejectedEmployee = await next.json() as { id: string };
    employeeIds.push(BigInt(rejectedEmployee.id));
    assert.equal((await call(`/api/employees/${rejectedEmployee.id}/reject`, "POST", admin.cookie, { rejectionReason: "Test rejection" })).status, 200);
    const stored = await prisma.employee.findUniqueOrThrow({ where: { id: BigInt(rejectedEmployee.id) } });
    assert.equal(stored.approvalStatus, "REJECTED");
    assert.equal(stored.employmentStatus, "INACTIVE");
    const logs = await prisma.auditLog.findMany({ where: { tableName: "employees", recordId: { in: employeeIds } } });
    assert.ok(logs.every((entry) => entry.action.length <= 20));
  } finally {
    if (employeeIds.length) {
      await prisma.auditLog.deleteMany({ where: { tableName: "employees", recordId: { in: employeeIds }, userId: { in: userIds } } });
      await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
    }
    if (userIds.length) {
      await prisma.userShopAssignment.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
  }
});
