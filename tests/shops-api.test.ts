import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { hash } from "bcryptjs";
import sharp from "sharp";
import { prisma } from "../lib/prisma";
import { removeImage } from "../lib/storage";

test("shop APIs enforce RBAC, allocate concurrent codes, filter, assign managers and protect photos", { skip: !process.env.SHOP_TEST_URL }, async () => {
  const base = process.env.SHOP_TEST_URL!;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const password = `Test-${suffix}!`;
  const passwordHash = await hash(password, 10);
  const userIds: bigint[] = [];
  const shopIds: bigint[] = [];
  let temporaryCompany: bigint | undefined;
  let categoryId: bigint | undefined;
  let photoUrl: string | undefined;
  const call = (path: string, method = "GET", cookie = "", data?: object) => fetch(`${base}${path}`, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined, redirect: "manual",
  });
  try {
    const roles = await prisma.role.findMany({ where: { roleCode: { in: ["FULL_ACCESS_ADMIN", "SHOP_MANAGER"] } } });
    const login = async (roleCode: string) => {
      const role = roles.find((item) => item.roleCode === roleCode);
      assert.ok(role);
      const user = await prisma.user.create({ data: {
        username: `test-${roleCode}-${suffix}`, fullName: "Temporary user", roleId: role.id, passwordHash,
      } });
      userIds.push(user.id);
      const response = await call("/api/auth/login", "POST", "", { username: user.username, password });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return { cookie, user };
    };
    const admin = await login("FULL_ACCESS_ADMIN");
    const manager = await login("SHOP_MANAGER");
    assert.equal((await call("/api/shops")).status, 401);
    assert.equal((await call("/api/shops", "GET", manager.cookie)).status, 403);
    assert.equal((await call("/api/shops", "POST", manager.cookie, {})).status, 403);
    assert.equal((await call("/shops", "GET", manager.cookie)).status, 307);

    const companyResponse = await call("/api/companies", "GET", admin.cookie);
    assert.equal(companyResponse.status, 200);
    const companies: { id: string; companySlot: number }[] = await companyResponse.json();
    let company = companies[0];
    if (!company) {
      const response = await call("/api/companies", "POST", admin.cookie, {
        companySlot: 1, companyCode: `T${suffix}`, nameEn: "Temporary", nameAr: "مؤقت",
        vatTrn: `9${String(randomInt(0, 10000000)).padStart(7, "0")}${String(randomInt(0, 10000000)).padStart(7, "0")}`,
        crNumber: `T${suffix}`, status: "ACTIVE",
      });
      assert.equal(response.status, 201);
      company = await response.json();
      temporaryCompany = BigInt(company.id);
    }
    const category = await prisma.shopCategory.create({ data: { nameEn: `Test ${suffix}`, nameAr: "اختبار" } });
    categoryId = category.id;
    const input = {
      companyId: company.id, categoryId: category.id.toString(), nameEn: `Test ${suffix}`, nameAr: "اختبار",
      settlementType: "OWN_STORE", status: "ACTIVE", googleMapUrl: "https://maps.google.com/",
      latitude: "24.7136001", longitude: "46.6753001",
    };
    const responses = await Promise.all(Array.from({ length: 5 }, () => call("/api/shops", "POST", admin.cookie, input)));
    const creations = await Promise.all(responses.map(async (response) => ({
      status: response.status,
      shop: response.status === 201 ? await response.json() as { id: string; shopCode: string; latitude: string } : null,
    })));
    for (const result of creations) if (result.shop) shopIds.push(BigInt(result.shop.id));
    const codes: bigint[] = [];
    for (const result of creations) {
      assert.equal(result.status, 201);
      const shop = result.shop;
      assert.ok(shop);
      assert.match(shop.shopCode, /^SHP-\d{4,16}$/);
      assert.equal(shop.latitude, input.latitude);
      codes.push(BigInt(shop.shopCode.slice(4)));
    }
    codes.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    for (let i = 1; i < codes.length; i++) assert.equal(codes[i], codes[i - 1] + BigInt(1));
    const id = shopIds[0].toString();
    const patch = await call(`/api/shops/${id}`, "PATCH", admin.cookie, { status: "INACTIVE", shopCode: "FORGED" });
    assert.equal(patch.status, 200);
    assert.notEqual((await patch.json()).shopCode, "FORGED");
    assert.equal((await call(`/api/shops/${id}`, "PATCH", manager.cookie, { status: "ACTIVE" })).status, 403);
    assert.equal((await call(`/api/shops/${id}`, "PATCH", admin.cookie, { googleMapUrl: "javascript:alert(1)" })).status, 400);
    const list = await call(`/api/shops?companySlot=${company.companySlot}&categoryId=${category.id}&status=INACTIVE&search=${suffix}`, "GET", admin.cookie);
    assert.equal(list.status, 200);
    const filtered: { id: string }[] = await list.json();
    assert.deepEqual(filtered.map((item) => item.id), [id]);

    const image = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#314a62" } }).png().toBuffer();
    const form = new FormData();
    form.append("file", new File([new Uint8Array(image)], "shop.png", { type: "image/png" }));
    assert.equal((await fetch(`${base}/api/shops/${id}/photo`, { method: "POST", headers: { Cookie: manager.cookie }, body: form })).status, 403);
    const upload = await fetch(`${base}/api/shops/${id}/photo`, { method: "POST", headers: { Cookie: admin.cookie }, body: form });
    assert.equal(upload.status, 200);
    const uploaded: { photoUrl: string } = await upload.json();
    photoUrl = uploaded.photoUrl;
    assert.match(photoUrl, /^\/api\/uploads\/shops\//);
    assert.equal((await call(photoUrl, "GET", manager.cookie)).status, 404);
    const updateUser = await call(`/api/users/${manager.user.id}`, "PATCH", admin.cookie, {
      username: manager.user.username, fullName: manager.user.fullName, role: "SHOP_MANAGER",
      preferredLang: "en", isActive: true, shopIds: [id],
    });
    assert.equal(updateUser.status, 200);
    assert.equal((await call(photoUrl, "GET", manager.cookie)).status, 200);
    const users = await call("/api/users", "GET", admin.cookie);
    const userData: { shops: { id: string; company: { companySlot: number } }[] } = await users.json();
    assert.equal(userData.shops.find((item) => item.id === id)?.company.companySlot, company.companySlot);
    const detail = await call(`/api/shops/${id}`, "GET", admin.cookie);
    const result: { company: { vatTrn: string }; userAssignments: { user: { id: string } }[] } = await detail.json();
    assert.equal(result.company.vatTrn.length, 15);
    assert.ok(result.userAssignments.some((item) => item.user.id === manager.user.id.toString()));
  } finally {
    if (userIds.length) await prisma.userShopAssignment.deleteMany({ where: { userId: { in: userIds } } });
    for (const id of shopIds) await prisma.shop.delete({ where: { id } });
    if (photoUrl) await removeImage(photoUrl);
    if (categoryId) await prisma.shopCategory.delete({ where: { id: categoryId } });
    if (temporaryCompany) await prisma.company.delete({ where: { id: temporaryCompany } });
    for (const id of userIds) await prisma.user.delete({ where: { id } });
    await prisma.$disconnect();
  }
});
