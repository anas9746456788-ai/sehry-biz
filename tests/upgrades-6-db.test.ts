import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { hash } from "bcryptjs";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { resolveApprovalSubmission, approvalTransition, parsePendingPaymentAllocations, applyPendingPaymentAllocations } from "../lib/approvals";
import { assertPeriodOpen } from "../lib/fiscal-period";
import { postExpense } from "../lib/accounting";

class Rollback extends Error {}

test("malformed pending payment approval fails without posting", { skip: !process.env.UPGRADE6_API_TEST_URL }, async () => {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const password = `Payment-${suffix}!`;
  let userId: bigint | undefined, paymentId: bigint | undefined, requestId: bigint | undefined;
  try {
    const [company, supplier, role] = await Promise.all([
      prisma.company.findFirstOrThrow(), prisma.supplier.findFirstOrThrow({ where: { status: "ACTIVE" } }),
      prisma.role.findUniqueOrThrow({ where: { roleCode: "FULL_ACCESS_ADMIN" } }),
    ]);
    const user = await prisma.user.create({ data: { username: `u6bad-${suffix}`, fullName: "Malformed payment test", roleId: role.id, passwordHash: await hash(password, 10) } });
    userId = user.id;
    const payment = await prisma.partyPayment.create({ data: { companyId: company.id, supplierId: supplier.id, direction: "OUTGOING_AP",
      paymentDate: new Date("2090-01-01T00:00:00Z"), amount: "10", paymentMethod: "CASH", recordedById: user.id, approvalStatus: "PENDING_ADMIN" } });
    paymentId = payment.id;
    const request = await prisma.approvalRequest.create({ data: { companyId: company.id, module: "PARTY_PAYMENT", recordId: payment.id,
      amount: "10", summaryText: '{"allocations":[', requestedById: user.id, status: "PENDING_ADMIN" } });
    requestId = request.id;
    const base = process.env.UPGRADE6_API_TEST_URL!;
    const login = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: user.username, password }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    const response = await fetch(`${base}/api/approvals/${request.id}/approve`, { method: "POST", headers: { Cookie: cookie } });
    assert.equal(response.status, 409);
    assert.equal((await response.json() as { error: string }).error, "INVALID_PENDING_ALLOCATIONS");
    assert.equal((await prisma.partyPayment.findUniqueOrThrow({ where: { id: payment.id } })).approvalStatus, "PENDING_ADMIN");
    assert.equal((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: request.id } })).status, "PENDING_ADMIN");
    assert.equal(await prisma.partyPaymentAllocation.count({ where: { partyPaymentId: payment.id } }), 0);
    assert.equal(await prisma.journalEntry.count({ where: { refTable: "party_payments", refId: payment.id } }), 0);
  } finally {
    if (requestId) await prisma.approvalRequest.deleteMany({ where: { id: requestId } });
    if (paymentId) await prisma.partyPayment.deleteMany({ where: { id: paymentId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
  }
});

test("pending payment allocations remain lossless beyond the summary limit", { skip: !process.env.UPGRADE6_DB_TEST }, async () => {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  await assert.rejects(prisma.$transaction(async (tx) => {
    const company = await tx.company.findFirstOrThrow({ orderBy: { companySlot: "asc" } });
    const role = await tx.role.findUniqueOrThrow({ where: { roleCode: "ACCOUNTANT" } });
    const user = await tx.user.create({ data: { username: `u6pay-${suffix}`, fullName: "Payment approval test", passwordHash: "x", roleId: role.id } });
    const category = await tx.shopCategory.findFirstOrThrow();
    const shop = await tx.shop.create({ data: { shopCode: `P${suffix}`, companyId: company.id, categoryId: category.id, nameEn: "Payment test", nameAr: "اختبار", settlementType: "OWN_STORE" } });
    const supplier = await tx.supplier.create({ data: { nameEn: `Payment supplier ${suffix}`, vatTrn: `9${suffix.padEnd(14, "0")}` } });
    await tx.approvalWorkflowRule.upsert({ where: { companyId_module: { companyId: company.id, module: "PARTY_PAYMENT" } },
      update: { minAmountThreshold: "0", isActive: true },
      create: { companyId: company.id, module: "PARTY_PAYMENT", minAmountThreshold: "0", isActive: true } });
    const bills = [];
    for (let index = 0; index < 30; index++) {
      bills.push(await tx.purchaseBill.create({ data: { companyId: company.id, shopId: shop.id, supplierId: supplier.id,
        billNumber: `P${suffix}-${index}`, billDate: new Date("2026-01-01T00:00:00Z"), amountExclTax: "1", taxAmount: "0", totalAmount: "1",
        paymentMethod: "CREDIT", paidAmount: "0", balanceDue: "1", paymentStatus: "UNPAID", createdBy: user.id } }));
    }
    const allocations = bills.map((bill) => ({ billId: bill.id.toString(), allocatedAmount: "1.00" }));
    assert.ok(JSON.stringify({ allocations }).length > 500);
    const payment = await tx.partyPayment.create({ data: { companyId: company.id, shopId: shop.id, supplierId: supplier.id,
      direction: "OUTGOING_AP", paymentDate: new Date("2026-01-01T00:00:00Z"), amount: "30", paymentMethod: "CASH", recordedById: user.id, approvalStatus: "PENDING_ADMIN" } });
    const resolution = await resolveApprovalSubmission(tx, { submitterRole: "ACCOUNTANT", companyId: company.id, shopId: shop.id,
      module: "PARTY_PAYMENT", recordId: payment.id, amount: new Prisma.Decimal(30), summaryText: "Payment test",
      paymentAllocations: allocations, requestedById: user.id });
    assert.ok(resolution.requestId);
    const audit = await tx.auditLog.findFirstOrThrow({ where: { tableName: "approval_requests", recordId: resolution.requestId, action: "APPR_SUBMIT" } });
    assert.deepEqual(parsePendingPaymentAllocations(audit.newValuesJson, "OUTGOING_AP", new Prisma.Decimal(30)), allocations);
    const request = await tx.approvalRequest.findUniqueOrThrow({ where: { id: resolution.requestId } });
    await applyPendingPaymentAllocations(tx, request, payment);
    assert.equal(await tx.partyPaymentAllocation.count({ where: { partyPaymentId: payment.id } }), 30);
    assert.equal(await tx.purchaseBill.count({ where: { id: { in: bills.map((bill) => bill.id) }, paymentStatus: "PAID" } }), 30);
    const malformedPayment = await tx.partyPayment.create({ data: { companyId: company.id, shopId: shop.id, supplierId: supplier.id,
      direction: "OUTGOING_AP", paymentDate: new Date("2026-01-01T00:00:00Z"), amount: "1", paymentMethod: "CASH", recordedById: user.id, approvalStatus: "PENDING_ADMIN" } });
    const malformed = await tx.approvalRequest.create({ data: { companyId: company.id, shopId: shop.id, module: "PARTY_PAYMENT", recordId: malformedPayment.id,
      amount: "1", summaryText: '{"allocations":[', requestedById: user.id, status: "PENDING_ADMIN" } });
    await assert.rejects(applyPendingPaymentAllocations(tx, malformed, malformedPayment), (error: unknown) =>
      error instanceof Error && "code" in error && error.code === "INVALID_PENDING_ALLOCATIONS");
    assert.equal(await tx.partyPaymentAllocation.count({ where: { partyPaymentId: malformedPayment.id } }), 0);
    assert.equal(await tx.journalEntry.count({ where: { refTable: "party_payments", refId: malformedPayment.id } }), 0);
    throw new Rollback();
  }, { timeout: 60000 }), Rollback);
});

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
