import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { resolveApprovalSubmission, approvalTransition } from "../lib/approvals";
import { assertPeriodOpen } from "../lib/fiscal-period";
import { postExpense } from "../lib/accounting";

class Rollback extends Error {}

test("Upgrade 6 PostgreSQL rollback-isolated approval workflow",{skip:!process.env.UPGRADE6_DB_TEST},async()=>{
  const suffix=randomUUID().replaceAll("-","").slice(0,10);
  await assert.rejects(prisma.$transaction(async(tx)=>{
    const company=await tx.company.findFirstOrThrow({orderBy:{companySlot:"asc"}});
    const category=await tx.shopCategory.findFirstOrThrow();
    const expenseCategory=await tx.expenseCategory.findFirstOrThrow();
    const shop=await tx.shop.create({data:{shopCode:`AP${suffix}`,companyId:company.id,categoryId:category.id,nameEn:"Approval test",nameAr:"اختبار الموافقة",settlementType:"OWN_STORE"}});
    const managerRole=await tx.role.findUniqueOrThrow({where:{roleCode:"SHOP_MANAGER"}});
    const accountantRole=await tx.role.findUniqueOrThrow({where:{roleCode:"ACCOUNTANT"}});
    const adminRole=await tx.role.findUniqueOrThrow({where:{roleCode:"FULL_ACCESS_ADMIN"}});
    const manager=await tx.user.create({data:{username:`u6m-${suffix}`,fullName:"Manager",passwordHash:"x",roleId:managerRole.id}});
    const accountant=await tx.user.create({data:{username:`u6a-${suffix}`,fullName:"Accountant",passwordHash:"x",roleId:accountantRole.id}});
    const admin=await tx.user.create({data:{username:`u6d-${suffix}`,fullName:"Admin",passwordHash:"x",roleId:adminRole.id}});
    await tx.approvalWorkflowRule.upsert({where:{companyId_module:{companyId:company.id,module:"EXPENSE"}},update:{minAmountThreshold:"100",requireAccountantStep:true,requireAdminStep:true,isActive:true},create:{companyId:company.id,module:"EXPENSE",minAmountThreshold:"100",requireAccountantStep:true,requireAdminStep:true,isActive:true}});

    const expense=await tx.companyExpense.create({data:{expenseCode:`U6-${suffix}`,companyId:company.id,shopId:shop.id,categoryId:expenseCategory.id,expenseDate:new Date("2026-12-10T00:00:00Z"),amountExclVat:"500",vatAmount:"75",totalAmount:"575",paymentMethod:"CASH",createdBy:manager.id,approvalStatus:"APPROVED"}});
    const resolution=await resolveApprovalSubmission(tx,{submitterRole:"SHOP_MANAGER",companyId:company.id,shopId:shop.id,module:"EXPENSE",recordId:expense.id,amount:expense.totalAmount,summaryText:"Approval test",requestedById:manager.id});
    await tx.companyExpense.update({where:{id:expense.id},data:{approvalStatus:resolution.status}});
    assert.equal(resolution.status,"PENDING_ACCOUNTANT");
    assert.equal(await tx.approvalRequest.count({where:{recordId:expense.id,module:"EXPENSE"}}),1);
    assert.equal(await tx.journalEntry.count({where:{refTable:"company_expenses",refId:expense.id}}),0);

    const request=await tx.approvalRequest.findFirstOrThrow({where:{recordId:expense.id,module:"EXPENSE"}});
    await tx.approvalRequest.update({where:{id:request.id},data:{status:"PENDING_ADMIN",accountantReviewedById:accountant.id,accountantReviewedAt:new Date(),currentStep:2}});
    await tx.approvalActionLog.create({data:{requestId:request.id,actorId:accountant.id,actorRoleCode:"ACCOUNTANT",action:"ACCOUNTANT_ENDORSED"}});
    assert.equal(approvalTransition("PENDING_ACCOUNTANT","ENDORSE","ACCOUNTANT"),"PENDING_ADMIN");
    await tx.companyExpense.update({where:{id:expense.id},data:{approvalStatus:"APPROVED"}});
    await tx.companyExpense.update({where:{id:expense.id},data:{isLocked:true}});
    await postExpense(tx,expense.id,admin.id);
    await tx.approvalRequest.update({where:{id:request.id},data:{status:"APPROVED",adminDecidedById:admin.id,adminDecidedAt:new Date()}});
    const journal=await tx.journalEntry.findFirstOrThrow({where:{refTable:"company_expenses",refId:expense.id},include:{lines:true}});
    const debit=journal.lines.reduce((sum,line)=>sum.plus(line.debit),new Prisma.Decimal(0));
    const credit=journal.lines.reduce((sum,line)=>sum.plus(line.credit),new Prisma.Decimal(0));
    assert.equal(debit.equals(credit),true);

    const period=await tx.fiscalPeriod.create({data:{companyId:company.id,name:"2026-11",startDate:new Date("2026-11-01T00:00:00Z"),endDate:new Date("2026-11-30T00:00:00Z"),status:"LOCKED",lockedById:admin.id,lockedAt:new Date()}});
    await assert.rejects(assertPeriodOpen(tx,company.id,new Date("2026-11-15T00:00:00Z")));
    await tx.fiscalPeriod.update({where:{id:period.id},data:{status:"OPEN",reopenedById:admin.id,reopenedAt:new Date(),reopenReason:"Test reopen"}});

    const rejectedExpense=await tx.companyExpense.create({data:{expenseCode:`U6R-${suffix}`,companyId:company.id,shopId:shop.id,categoryId:expenseCategory.id,expenseDate:new Date("2026-12-12T00:00:00Z"),amountExclVat:"300",vatAmount:"45",totalAmount:"345",paymentMethod:"CASH",createdBy:manager.id,approvalStatus:"APPROVED"}});
    const rejectedResolution=await resolveApprovalSubmission(tx,{submitterRole:"SHOP_MANAGER",companyId:company.id,shopId:shop.id,module:"EXPENSE",recordId:rejectedExpense.id,amount:rejectedExpense.totalAmount,summaryText:"Rejected test",requestedById:manager.id});
    await tx.companyExpense.update({where:{id:rejectedExpense.id},data:{approvalStatus:rejectedResolution.status}});
    const rejectedRequest=await tx.approvalRequest.findFirstOrThrow({where:{recordId:rejectedExpense.id,module:"EXPENSE"}});
    await tx.approvalRequest.update({where:{id:rejectedRequest.id},data:{status:"REJECTED",rejectionReason:"Test rejection"}});
    await tx.companyExpense.update({where:{id:rejectedExpense.id},data:{approvalStatus:"REJECTED"}});
    assert.equal(await tx.journalEntry.count({where:{refTable:"company_expenses",refId:rejectedExpense.id}}),0);

    throw new Rollback();
  },{timeout:60000}),Rollback);
});
