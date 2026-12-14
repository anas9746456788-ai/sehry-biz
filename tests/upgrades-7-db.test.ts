import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma";
import { calculateGosi } from "../lib/gosi";
import { assertPeriodOpen } from "../lib/fiscal-period";

class Rollback extends Error {}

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
