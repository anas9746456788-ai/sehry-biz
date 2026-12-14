import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function POST(request:Request){
  try{
    assertSameOrigin(request);
    const user=await requireAdmin();
    const body=await readJson(request);
    if(!body||typeof body!=="object"||Array.isArray(body))throw new ApiError(400,"INVALID_INPUT");
    const b=body as Record<string,unknown>;
    if(typeof b.companyId!=="string"||!/^[1-9]\d*$/.test(b.companyId))throw new ApiError(400,"INVALID_INPUT");
    const companyId=BigInt(b.companyId);
    const company=await prisma.company.findUnique({where:{id:companyId},select:{id:true}});
    if(!company)throw new ApiError(404,"NOT_FOUND");
    const alertRules=b.alertRules as Record<string,unknown>|undefined;
    const approvalRules=b.approvalRules as Record<string,unknown>|undefined;
    await prisma.$transaction(async(tx)=>{
      if(alertRules){
        const cash=new Prisma.Decimal(typeof alertRules.cashVarianceThreshold==="string"?alertRules.cashVarianceThreshold:"50");
        const cod=Number(alertRules.codPendingMaxHours??24),deposit=Number(alertRules.depositVerifyMaxHours??48),overdue=Number(alertRules.overdueBillAlertDays??0);
        if(!cash.isFinite()||cash.isNegative()||!Number.isInteger(cod)||cod<0||!Number.isInteger(deposit)||deposit<0||!Number.isInteger(overdue)||overdue<0)throw new ApiError(400,"INVALID_INPUT");
        await tx.operationalAlertRule.upsert({
          where:{companyId},
          update:{cashVarianceThreshold:cash,codPendingMaxHours:cod,depositVerifyMaxHours:deposit,missingSalesAlertEnabled:alertRules.missingSalesAlertEnabled===true,overdueBillAlertDays:overdue,updatedById:BigInt(user.id)},
          create:{companyId,cashVarianceThreshold:cash,codPendingMaxHours:cod,depositVerifyMaxHours:deposit,missingSalesAlertEnabled:alertRules.missingSalesAlertEnabled===true,overdueBillAlertDays:overdue,updatedById:BigInt(user.id)},
        });
        await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"operational_alert_rules",recordId:companyId,action:"ALERT_RULE_SAVE",newValuesJson:{companyId:companyId.toString(),cashVarianceThreshold:cash.toFixed(2)}}});
      }
      if(approvalRules){
        for(const moduleCode of ["EXPENSE","PURCHASE_BILL","PARTY_PAYMENT"] as const){
          const rule=approvalRules[moduleCode];
          if(!rule||typeof rule!=="object")continue;
          const r=rule as Record<string,unknown>;
          const threshold=new Prisma.Decimal(typeof r.minAmountThreshold==="string"?r.minAmountThreshold:"0");
          if(!threshold.isFinite()||threshold.isNegative())throw new ApiError(400,"INVALID_INPUT");
          await tx.approvalWorkflowRule.upsert({
            where:{companyId_module:{companyId,module:moduleCode}},
            update:{minAmountThreshold:threshold,requireAccountantStep:r.requireAccountantStep===true,requireAdminStep:r.requireAdminStep===true,isActive:r.isActive===true},
            create:{companyId,module:moduleCode,minAmountThreshold:threshold,requireAccountantStep:r.requireAccountantStep===true,requireAdminStep:r.requireAdminStep===true,isActive:r.isActive===true},
          });
        }
        await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"approval_workflow_rules",recordId:companyId,action:"APPR_RULE_SAVE",newValuesJson:{companyId:companyId.toString()}}});
      }
    });
    return jsonResponse({saved:true});
  }catch(error){return apiError(error);}
}
