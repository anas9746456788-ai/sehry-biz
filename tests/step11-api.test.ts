import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import sharp from "sharp";
import { prisma } from "../lib/prisma";
import { removeImage } from "../lib/storage";
import { iqamaStatus } from "../lib/vehicles";

test("driver Iqama check uses Saudi dates and the 15-day boundary", () => {
  const driver = { id: BigInt(1), empCode: "E", nameEn: "Test", nameAr: "Test", employmentStatus: "ACTIVE",
    nationalIdNo: "123", saudiIdExp: new Date("2026-01-16T00:00:00Z") };
  const now = new Date("2026-01-01T10:00:00Z");
  assert.equal(iqamaStatus(driver, now), "EXPIRING_SOON");
  assert.equal(iqamaStatus({ ...driver, saudiIdExp: new Date("2026-01-17T00:00:00Z") }, now), "VALID");
  assert.equal(iqamaStatus({ ...driver, saudiIdExp: new Date("2025-12-31T00:00:00Z") }, now), "EXPIRED");
  assert.equal(iqamaStatus({ ...driver, nationalIdNo: null }, now), "MISSING");
  assert.equal(iqamaStatus({ ...driver, saudiIdExp: null }, now), "MISSING");
});

test("transfers and vehicles enforce scope, auditing and document protection", { skip: !process.env.STEP11_TEST_URL }, async () => {
  const base = process.env.STEP11_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`, passwordHash = await hash(password, 10);
  const companyIds: bigint[] = [], shopIds: bigint[] = [], userIds: bigint[] = [], employeeIds: bigint[] = [], vehicleIds: bigint[] = [], images: string[] = [];
  let positionId: bigint | null = null, categoryId: bigint | null = null, nationalityId: bigint | null = null;
  const request = (path: string, method = "GET", cookie = "", data?: object) => fetch(`${base}${path}`, {
    method, redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  const safe = (data: unknown) => assert.doesNotMatch(JSON.stringify(data), /basicSalary|housingAllowance|transportAllowance|otherAllowances|gosiApplicable|grossSalary/i);
  try {
    async function company(slot: number) {
      const existing = await prisma.company.findUnique({ where: { companySlot: slot } });
      if (existing) return existing;
      const created = await prisma.company.create({ data: { companySlot: slot, companyCode: `T${slot}${suffix}`, nameEn: "Test", nameAr: "اختبار",
        vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`, crNumber: `T${slot}${suffix}` } });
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
      const user = await prisma.user.create({ data: { username: `step11-${roleCode}-${suffix}`, fullName: "Test", roleId: role.id, passwordHash } });
      userIds.push(user.id);
      const response = await request("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200); const cookie = response.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
      return { user, cookie };
    }
    const admin = await login("FULL_ACCESS_ADMIN"), manager = await login("SHOP_MANAGER");
    for (const [n, companyId] of [[0, c1.id], [1, c1.id], [2, c2.id]] as const) {
      const shop = await prisma.shop.create({ data: { shopCode: `T${n}${suffix}`, companyId, categoryId: category.id, nameEn: "Test", nameAr: "اختبار", settlementType: "OWN_STORE" } });
      shopIds.push(shop.id);
    }
    await prisma.userShopAssignment.create({ data: { userId: manager.user.id, shopId: shopIds[0] } });
    const employee = await prisma.employee.create({ data: { empCode: `T${suffix}`, shopId: shopIds[0], nationalityId: nationality.id,
      jobPositionId: position.id, nameEn: "Test employee", nameAr: "اختبار", phone: "0", submittedBy: manager.user.id,
      nationalIdNo: `T${suffix}`, saudiIdExp: new Date("2100-01-01") } }); employeeIds.push(employee.id);
    assert.equal((await request("/api/vehicles", "GET", manager.cookie)).status, 403);
    assert.equal((await request("/api/vehicles", "POST", manager.cookie, {})).status, 403);
    assert.equal((await request("/api/vehicles/preview-code", "GET", manager.cookie)).status, 403);
    assert.equal((await request("/api/vehicles/preview-code", "GET", admin.cookie)).status, 200);
    const destinations = await request(`/api/employees/${employee.id}/transfer-destinations`, "GET", manager.cookie);
    assert.equal(destinations.status, 200);
    const choices: { id: string }[] = await destinations.json();
    const selected = choices.find((item) => item.id === String(shopIds[1])); assert.ok(selected);
    assert.deepEqual(Object.keys(selected).sort(), ["id", "nameAr", "nameEn", "shopCode"]);
    assert.ok(!choices.some((item) => item.id === String(shopIds[2])));
    const transfer = { toShopId: String(shopIds[1]), newStatus: "ON_LEAVE", effectiveDate: "2026-01-01", remarks: "Test" };
    assert.equal((await request(`/api/employees/${employee.id}/transfers`, "POST", manager.cookie, { ...transfer, toShopId: String(shopIds[2]) })).status, 403);
    assert.equal((await request(`/api/employees/${employee.id}/transfers`, "POST", manager.cookie, { ...transfer, toShopId: "", newStatus: "ACTIVE" })).status, 400);
    const changed = await request(`/api/employees/${employee.id}/transfers`, "POST", manager.cookie, transfer);
    assert.equal(changed.status, 201); safe(await changed.json());
    assert.equal((await request(`/api/employees/${employee.id}`, "GET", manager.cookie)).status, 403);
    assert.equal((await request(`/api/employees/${employee.id}/transfer-destinations`, "GET", manager.cookie)).status, 403);
    assert.equal((await request(`/api/employees/${employee.id}/transfers`, "POST", manager.cookie, transfer)).status, 403);
    assert.equal((await request(`/api/employees/${employee.id}/transfers`, "POST", manager.cookie, {})).status, 403);
    const historyResponse = await request(`/api/employees/${employee.id}/transfers`, "GET", manager.cookie);
    assert.equal(historyResponse.status, 200); const history = await historyResponse.json(); safe(history);
    assert.equal(history.length, 1); assert.equal(history[0].toShop.id, String(shopIds[1]));
    assert.deepEqual(Object.keys(history[0].toShop).sort(), ["id", "nameAr", "nameEn", "shopCode"]);
    const unrelated = await prisma.employee.create({ data: { empCode: `X${suffix}`, shopId: shopIds[2], nationalityId: nationality.id,
      jobPositionId: position.id, nameEn: "Other", nameAr: "Other", phone: "0", submittedBy: admin.user.id } });
    employeeIds.push(unrelated.id);
    await prisma.employeeTransfer.create({ data: { empId: unrelated.id, fromShopId: shopIds[2], toShopId: shopIds[2], oldStatus: "ACTIVE",
      newStatus: "SUSPENDED", effectiveDate: new Date("2026-01-01"), changedBy: admin.user.id } });
    const managerHistory = await (await request("/api/transfers", "GET", manager.cookie)).json();
    safe(managerHistory); assert.ok(!managerHistory.some((row: { empId: string }) => row.empId === String(unrelated.id)));
    assert.equal((await prisma.employee.findUniqueOrThrow({ where: { id: employee.id } })).employmentStatus, "ON_LEAVE");
    assert.equal(await prisma.auditLog.count({ where: { tableName: "employees", recordId: employee.id, action: "EMPLOYEE_TRANSFER", userId: manager.user.id } }), 1);
    const make = async (plate: string) => request("/api/vehicles", "POST", admin.cookie, {
      companyId: String(c1.id), shopId: String(shopIds[0]), driverEmpId: "", numberPlateEn: plate, numberPlateAr: plate,
      status: "ACTIVE", istimaraExp: "", tameenExp: "", fahasExp: "", operatingCardExp: "", vehicleCode: "VEH-999999",
    });
    const maxRows = await prisma.$queryRaw<{ max_code: string }[]>`SELECT COALESCE(MAX(SUBSTRING("vehicle_code" FROM 5)::bigint), 0)::text AS max_code FROM vehicles WHERE vehicle_code ~ '^VEH-[0-9]{4,16}$'`;
    const invalidDriver = await request("/api/vehicles", "POST", admin.cookie, { companyId: String(c1.id), shopId: String(shopIds[0]),
      driverEmpId: String(employee.id), numberPlateEn: `I${suffix}`, numberPlateAr: "test", status: "ACTIVE" });
    assert.equal(invalidDriver.status, 400);
    const responses = await Promise.all([make(`A${suffix}`), make(`B${suffix}`)]);
    for (const response of responses) assert.equal(response.status, 201);
    const vehicles = await Promise.all(responses.map((response) => response.json()));
    vehicles.forEach((v) => vehicleIds.push(BigInt(v.id)));
    const start = BigInt(maxRows[0].max_code);
    assert.deepEqual(vehicles.map((v) => v.vehicleCode).sort(), [BigInt(1), BigInt(2)].map((n) => `VEH-${String(start + n).padStart(4, "0")}`).sort());
    assert.ok(vehicles.every((v) => v.vehicleCode !== "VEH-999999"));
    assert.equal((await request(`/api/vehicles/${vehicles[0].id}`, "GET", manager.cookie)).status, 403);
    await prisma.employee.update({ where: { id: employee.id }, data: { employmentStatus: "ACTIVE" } });
    const assign = await request(`/api/vehicles/${vehicles[0].id}`, "PATCH", admin.cookie, { driverEmpId: String(employee.id), vehicleCode: "VEH-999999" });
    assert.equal(assign.status, 200); const assigned = await assign.json(); assert.equal(assigned.driverIqamaWarning, "VALID"); assert.equal(assigned.vehicleCode, vehicles[0].vehicleCode);
    await prisma.employee.update({ where: { id: employee.id }, data: { saudiIdExp: new Date("2000-01-01") } });
    assert.equal((await (await request(`/api/vehicles/${vehicles[0].id}`, "GET", admin.cookie)).json()).driverIqamaWarning, "EXPIRED");
    for (const [field, type, content] of [
      ["istimaraDocUrl", "image/webp", await sharp({ create: { width: 20, height: 20, channels: 3, background: "#abcdef" } }).webp().toBuffer()],
      ["tameenDocUrl", "application/pdf", Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n")],
    ] as const) {
      const data = new FormData(); data.append("field", field); data.append("file", new Blob([new Uint8Array(content)], { type }), type === "application/pdf" ? "test.pdf" : "test.webp");
      const upload = await fetch(`${base}/api/vehicles/${vehicles[0].id}/docs`, { method: "POST", headers: { Cookie: admin.cookie }, body: data });
      assert.equal(upload.status, 200); const body = await upload.json(); images.push(body[field]);
      assert.equal((await request(body[field], "GET", manager.cookie)).status, 403);
      const read = await request(body[field], "GET", admin.cookie); assert.equal(read.status, 200);
      assert.equal(read.headers.get("content-type"), type === "application/pdf" ? "application/pdf" : "image/webp");
    }
    assert.equal(await prisma.auditLog.count({ where: { tableName: "vehicles", recordId: { in: vehicleIds }, userId: admin.user.id } }), 5);
    assert.equal((await request(`/api/vehicles/${vehicles[0].id}/docs`, "DELETE", manager.cookie, { field: "istimaraDocUrl" })).status, 403);
    const deletion = await request(`/api/vehicles/${vehicles[0].id}/docs`, "DELETE", admin.cookie, { field: "istimaraDocUrl" });
    assert.equal(deletion.status, 200); assert.equal((await deletion.json()).istimaraDocUrl, null);
    assert.equal((await request(images[0], "GET", admin.cookie)).status, 404);
  } finally {
    if (userIds.length) await prisma.auditLog.deleteMany({ where: { userId: { in: userIds }, OR: [{ tableName: "employees", recordId: { in: employeeIds } }, { tableName: "vehicles", recordId: { in: vehicleIds } }] } });
    if (vehicleIds.length) await prisma.vehicle.deleteMany({ where: { id: { in: vehicleIds } } });
    for (const url of images) await removeImage(url);
    if (employeeIds.length) await prisma.employeeTransfer.deleteMany({ where: { empId: { in: employeeIds } } });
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
