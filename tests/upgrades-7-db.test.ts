import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma";
import { calculateGosi } from "../lib/gosi";
import { assertPeriodOpen } from "../lib/fiscal-period";

class Rollback extends Error {}

test("employee import commit rejects invalid salaries before creating staff", { skip: !process.env.UPGRADE7_API_TEST_URL }, async () => {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const password = `Import-${suffix}!`;
  const userIds: bigint[] = [];
  const code = `U7I-${suffix}`;
  try {
    const company = await prisma.company.findFirstOrThrow({ orderBy: { companySlot: "asc" } });
    const role = await prisma.role.findUniqueOrThrow({ where: { roleCode: "FULL_ACCESS_ADMIN" } });
    const user = await prisma.user.create({ data: { username: `u7import-${suffix}`, fullName: "Import test", passwordHash: await hash(password, 10), roleId: role.id } });
    userIds.push(user.id);
    const base = process.env.UPGRADE7_API_TEST_URL!;
    const login = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: user.username, password }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    const row = { code, nameen: "Import test", namear: "اختبار", shopcode: "TEST", nationalid: "1234567890", basic: "0" };
    const form = new FormData();
    form.set("companyId", company.id.toString()); form.set("importType", "EMPLOYEES");
    form.set("file", new File([`code,nameEn,nameAr,shopCode,nationalId,basic\n${code},Import test,اختبار,TEST,1234567890,0\n`], "employees.csv", { type: "text/csv" }));
    const previewResponse = await fetch(`${base}/api/imports/preview`, { method: "POST", headers: { Cookie: cookie }, body: form });
    assert.equal(previewResponse.status, 200);
    const preview = await previewResponse.json() as { preview: { status: string; errors: string[] }[] };
    assert.equal(preview.preview[0].status, "Error");
    assert.ok(preview.preview[0].errors.some((error) => error.includes("Basic salary")));
    for (const basic of ["", "0", "-500"]) {
      const response: Response = await fetch(`${base}/api/imports/commit`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ companyId: company.id.toString(), importType: "EMPLOYEES", rows: [{ ...row, basic }] }) });
      assert.equal(response.status, 400);
      const result = await response.json() as { rowErrors: { rowIndex: number; errors: string[] }[] };
      assert.equal(result.rowErrors[0].rowIndex, 2);
      assert.ok(result.rowErrors[0].errors.some((error) => error.includes("Basic salary")));
      assert.equal(await prisma.employee.count({ where: { empCode: code } }), 0);
    }
    for (const roleCode of ["ACCOUNTANT", "SHOP_MANAGER"]) {
      const restrictedRole = await prisma.role.findUniqueOrThrow({ where: { roleCode } });
      const restricted = await prisma.user.create({ data: { username: `u7${roleCode}-${suffix}`, fullName: "Import RBAC test", passwordHash: await hash(password, 10), roleId: restrictedRole.id } });
      userIds.push(restricted.id);
      const restrictedLogin = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: restricted.username, password }) });
      assert.equal(restrictedLogin.status, 200);
      const restrictedCookie = restrictedLogin.headers.get("set-cookie")?.split(";")[0];
      assert.ok(restrictedCookie);
      const response: Response = await fetch(`${base}/api/imports/commit`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: restrictedCookie },
        body: JSON.stringify({ companyId: company.id.toString(), importType: "EMPLOYEES", rows: [row] }) });
      assert.equal(response.status, 403);
    }
  } finally {
    if (userIds.length) {
      await prisma.dataImportJob.deleteMany({ where: { importedById: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
  }
});

test("Upgrade 7 PostgreSQL rollback-isolated GOSI/import/custom fields",{skip:!process.env.UPGRADE7_DB_TEST},async()=>{
  const suffix=randomUUID().replaceAll("-","").slice(0,10);
  await assert.rejects(prisma.$transaction(async(tx)=>{
    const company=await tx.company.findFirstOrThrow({orderBy:{companySlot:"asc"}});
    const category=await tx.shopCategory.findFirstOrThrow();
    const shop=await tx.shop.create({data:{shopCode:`U7-${suffix}`,companyId:company.id,categoryId:category.id,nameEn:"Upgrade 7",nameAr:"ترقية ٧",settlementType:"OWN_STORE"}});
    const nationality=await tx.nationality.findFirstOrThrow();
    const position=await tx.jobPosition.findFirstOrThrow();
    const admin=await tx.role.findUniqueOrThrow({where:{roleCode:"FULL_ACCESS_ADMIN"}});
    const user=await tx.user.create({data:{username:`u7-${suffix}`,fullName:"Upgrade 7",passwordHash:"x",roleId:admin.id}});
    const employee=await tx.employee.create({data:{empCode:`U7E-${suffix}`,shopId:shop.id,nameEn:"GOSI Test",nameAr:"اختبار التأمينات",nationalityId:nationality.id,jobPositionId:position.id,phone:"+966",phoneCode:"+966",nationalIdNo:`1${"0".repeat(9)}`,joiningDate:new Date("2026-01-01T00:00:00Z"),isSaudiNational:true,gosiWageOverride:"10000",gosiExcluded:false,bankShortCode:"RJHI",approvalStatus:"APPROVED",submittedBy:user.id,basicSalary:"10000",housingAllowance:"3000"}});
    const config=await tx.companyPayrollConfig.upsert({where:{companyId:company.id},update:{gosiWageCap:"45000",saudiEmployeeGosiRate:"9.75",saudiEmployerGosiRate:"11.75",nonSaudiEmployerGosiRate:"2"},create:{companyId:company.id,gosiWageCap:"45000",saudiEmployeeGosiRate:"9.75",saudiEmployerGosiRate:"11.75",nonSaudiEmployerGosiRate:"2"}});
    const gosi=calculateGosi({gosiExcluded:employee.gosiExcluded,isSaudiNational:employee.isSaudiNational,gosiWageOverride:employee.gosiWageOverride,basicSalary:employee.basicSalary,housingAllowance:employee.housingAllowance,config});
    assert.equal(gosi.gosiWageBase.toFixed(2),"10000.00");
    assert.equal(gosi.gosiEmployeeShare.toFixed(2),"975.00");
    assert.equal(gosi.gosiEmployerShare.toFixed(2),"1175.00");

    await tx.fiscalPeriod.create({data:{companyId:company.id,name:"2026-12",startDate:new Date("2026-12-01T00:00:00Z"),endDate:new Date("2026-12-31T00:00:00Z"),status:"LOCKED",lockedById:user.id,lockedAt:new Date()}});
    await assert.rejects(assertPeriodOpen(tx,company.id,new Date("2026-12-15T00:00:00Z")));

    const def=await tx.customFieldDefinition.create({data:{companyId:company.id,entityType:"EMPLOYEE",fieldKey:`test_${suffix}`,labelEn:"Test field",labelAr:"حقل اختبار",fieldType:"TEXT",isRequired:true,isActive:true,sortOrder:1}});
    await tx.customFieldValue.create({data:{definitionId:def.id,entityType:"EMPLOYEE",entityId:employee.id.toString(),valueText:"persisted"}});
    assert.equal((await tx.customFieldValue.findUniqueOrThrow({where:{definitionId_entityId:{definitionId:def.id,entityId:employee.id.toString()}}})).valueText,"persisted");

    throw new Rollback();
  },{timeout:60000}),Rollback);
});
