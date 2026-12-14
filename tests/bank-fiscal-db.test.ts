import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { assertPeriodOpen } from "../lib/fiscal-period";
import { postJournal } from "../lib/accounting";

class Rollback extends Error {}

test("Upgrade 5 PostgreSQL rollback-isolated bank and fiscal checks", { skip: !process.env.BANK_FISCAL_DB_TEST }, async () => {
  const suffix=randomUUID().replaceAll("-","").slice(0,10);
  await assert.rejects(prisma.$transaction(async (tx)=>{
    const company=await tx.company.findFirstOrThrow({orderBy:{companySlot:"asc"}});
    const gl=await tx.chartOfAccount.findUnique({where:{accountCode:"1020"}}) ?? await tx.chartOfAccount.findFirstOrThrow({where:{accountType:"ASSET"}});
    const admin=await tx.role.findUniqueOrThrow({where:{roleCode:"FULL_ACCESS_ADMIN"}});
    const user=await tx.user.create({data:{username:`bf-db-${suffix}`,fullName:"Bank Fiscal DB",passwordHash:"x",roleId:admin.id}});
    const account=await tx.bankAccount.create({data:{companyId:company.id,glAccountId:gl.id,nameEn:`Bank ${suffix}`,nameAr:"بنك اختبار",bankName:"Test Bank",accountNumber:`A${suffix}`,iban:`SA${"0".repeat(22)}`,openingBalance:"1000",openingBalanceDate:new Date("2026-12-01T00:00:00Z")}});
    await tx.$executeRaw`SAVEPOINT duplicate_account`;
    await assert.rejects(tx.bankAccount.create({data:{companyId:company.id,nameEn:"Duplicate",nameAr:"مكرر",bankName:"Test",accountNumber:`A${suffix}`,iban:`SA${"1".repeat(22)}`,openingBalanceDate:new Date("2026-12-01T00:00:00Z")}}));
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT duplicate_account`;
    const recon=await tx.bankReconciliation.create({data:{companyId:company.id,bankAccountId:account.id,statementFromDate:new Date("2026-12-01T00:00:00Z"),statementToDate:new Date("2026-12-31T00:00:00Z"),statementOpeningBalance:"1000",statementClosingBalance:"1075",bookClosingBalance:"1075",differenceAmount:"0",status:"DRAFT"}});
    const line1=await tx.bankStatementLine.create({data:{reconciliationId:recon.id,txnDate:new Date("2026-12-10T00:00:00Z"),description:"Settlement",creditAmount:"75",matchStatus:"MATCHED",matchedSourceType:"CHANNEL_SETTLEMENT",matchedSourceId:`cs-${suffix}`}});
    await tx.$executeRaw`SAVEPOINT duplicate_match`;
    await assert.rejects(tx.bankStatementLine.create({data:{reconciliationId:recon.id,txnDate:new Date("2026-12-11T00:00:00Z"),description:"Duplicate",creditAmount:"75",matchStatus:"MATCHED",matchedSourceType:"CHANNEL_SETTLEMENT",matchedSourceId:`cs-${suffix}`}}));
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT duplicate_match`;

    await tx.bankStatementLine.update({where:{id:line1.id},data:{matchStatus:"UNMATCHED",matchedSourceType:null,matchedSourceId:null}});
    await tx.bankStatementLine.update({where:{id:line1.id},data:{matchStatus:"MATCHED",matchedSourceType:"CHANNEL_SETTLEMENT",matchedSourceId:`cs-${suffix}`}});
    await tx.bankReconciliation.update({where:{id:recon.id},data:{status:"RECONCILED",reconciledById:user.id,reconciledAt:new Date(),differenceAmount:"0"}});
    await tx.$executeRaw`SAVEPOINT reconciled_line`;
    await assert.rejects(tx.bankStatementLine.update({where:{id:line1.id},data:{description:"Cannot alter"}}));
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT reconciled_line`;
    await tx.$executeRaw`SAVEPOINT reconciled_recon`;
    await assert.rejects(tx.bankReconciliation.update({where:{id:recon.id},data:{notes:"Cannot alter"}}));
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT reconciled_recon`;

    const period=await tx.fiscalPeriod.create({data:{companyId:company.id,name:"2026-12",startDate:new Date("2026-12-01T00:00:00Z"),endDate:new Date("2026-12-31T00:00:00Z"),status:"LOCKED",lockedById:user.id,lockedAt:new Date()}});
    await tx.$executeRaw`SAVEPOINT period_overlap`;
    await assert.rejects(tx.fiscalPeriod.create({data:{companyId:company.id,name:"2026-11",startDate:new Date("2026-11-30T00:00:00Z"),endDate:new Date("2026-12-02T00:00:00Z"),status:"OPEN"}}));
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT period_overlap`;
    await assert.rejects(assertPeriodOpen(tx,company.id,new Date("2026-12-15T00:00:00Z")));
    await tx.fiscalPeriod.update({where:{id:period.id},data:{status:"OPEN",reopenedById:user.id,reopenedAt:new Date(),reopenReason:"Correction approved"}});
    await assert.doesNotReject(assertPeriodOpen(tx,company.id,new Date("2026-12-15T00:00:00Z")));

    await assert.doesNotReject(postJournal(tx,{
      companyId:company.id,entryDate:new Date("2026-12-15T00:00:00Z"),refTable:"bank_statement_lines",refId:line1.id,
      description:"Bank fee adjustment",postedBy:user.id,
      lines:[
        {accountCode:"6080",debit:new Prisma.Decimal(25),credit:new Prisma.Decimal(0),shopId:null,narration:"Fee"},
        {accountCode:"1020",debit:new Prisma.Decimal(0),credit:new Prisma.Decimal(25),shopId:null,narration:"Bank"},
      ],
    }));
    throw new Rollback();
  },{timeout:60000}),Rollback);
});
