import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import sharp from "sharp";
import { prisma } from "../lib/prisma";
import { removeImage } from "../lib/storage";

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
  const safe = (value: unknown) => assert.doesNotMatch(JSON.stringify(value), /basicSalary|housingAllowance|transportAllowance|otherAllowances|gosiApplicable/i);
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
    const payload = { shopId: String(shops[0]), nationalityId: String(nationality.id), jobPositionId: String(position.id),
      nameEn: "Test employee", nameAr: "موظف اختبار", phoneCode: "+966", phone: "0500000000",
      isExternal: false, extEmployerName: "Ignore", extEmployerPhone: "Ignore", careOfDetails: "Care",
      paymentMethod: "WPS_BANK", contractType: "FIXED_TERM", nationalIdNo: suffix,
      basicSalary: "999999", housingAllowance: "88", transportAllowance: "77", otherAllowances: "66", gosiApplicable: true, approvalStatus: "APPROVED" };
    assert.equal((await call("/employees", "GET", manager.cookie)).status, 307);
    assert.equal((await call("/api/employees", "POST", manager.cookie, { ...payload, shopId: String(shops[1]) })).status, 403);
    assert.equal((await call("/api/employees", "POST", manager.cookie, { ...payload, isExternal: true, extEmployerName: "", extEmployerPhone: "" })).status, 400);
    assert.equal((await call("/api/employees", "POST", manager.cookie, { ...payload, bankIban: "SA123" })).status, 400);
    const created = await call("/api/employees", "POST", manager.cookie, payload);
    assert.equal(created.status, 201);
    const employee = await created.json();
    employees.push(BigInt(employee.id)); safe(employee);
    assert.equal(employee.approvalStatus, "PENDING_ADMIN_APPROVAL");
    assert.equal(employee.extEmployerName, null);
    assert.equal(employee.careOfDetails, "Care");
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
    assert.equal((await call(`/api/employees/${employee.id}`, "PATCH", manager.cookie, { shopId: String(shops[1]) })).status, 403);
    const patch = await call(`/api/employees/${employee.id}`, "PATCH", manager.cookie, { careOfPhone: "123", basicSalary: "1", approvalStatus: "APPROVED" });
    assert.equal(patch.status, 200); safe(await patch.json());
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
    await prisma.employee.update({ where: { id: BigInt(employee.id) }, data: { approvalStatus: "APPROVED" } });
    assert.equal((await call(`/api/employees/${employee.id}`, "PATCH", manager.cookie, { phone: "1" })).status, 403);
    const retry = new FormData(); retry.append("employeeId", employee.id); retry.append("field", "photoUrl");
    retry.append("file", new Blob([new Uint8Array(raw)], { type: "image/webp" }), "photo.webp");
    assert.equal((await fetch(`${base}/api/employees/upload-doc`, { method: "POST", headers: { Cookie: manager.cookie }, body: retry })).status, 403);
    await prisma.userShopAssignment.deleteMany({ where: { userId: manager.user.id, shopId: shops[0] } });
    assert.equal((await call(uploaded.photoUrl, "GET", manager.cookie)).status, 404);
  } finally {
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
