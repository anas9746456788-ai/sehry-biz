import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin } from "@/lib/api";
import { assertCompanyAccess, parseId, requireAdmin } from "@/lib/auth";
import { assertPeriodOpen } from "@/lib/fiscal-period";
import { postBill, postExpense, postPartyPayment } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { applyPendingPaymentAllocations } from "@/lib/approvals";

export async function POST(request: Request, context:{params:Promise<{id:string}>}) {
  try {
    assertSameOrigin(request);
    const user=await requireAdmin();
    const id=parseId((await context.params).id);
    if(!id)throw new ApiError(404,"NOT_FOUND");
    const row=await prisma.$transaction(async(tx)=>{
      const request=await tx.approvalRequest.findUnique({where:{id}});
      if(!request)throw new ApiError(404,"NOT_FOUND");
      assertCompanyAccess(user,request.companyId);
      if(request.status==="APPROVED"||request.status==="REJECTED"||request.status==="CANCELLED")throw new ApiError(409,"DOUBLE_APPROVAL");
      if(request.status!== "PENDING_ACCOUNTANT" && request.status!== "PENDING_ADMIN")throw new ApiError(409,"INVALID_APPROVAL_TRANSITION");

      let transactionDate:Date;
      if(request.module==="EXPENSE"){
        const expense=await tx.companyExpense.findUnique({where:{id:request.recordId},select:{expenseDate:true,approvalStatus:true,isLocked:true}});
        if(!expense)throw new ApiError(404,"NOT_FOUND");
        transactionDate=expense.expenseDate;
        await assertPeriodOpen(tx,request.companyId,transactionDate);
        await tx.companyExpense.update({where:{id:request.recordId},data:{approvalStatus:"APPROVED"}});
        await tx.companyExpense.update({where:{id:request.recordId},data:{isLocked:true}});
        await postExpense(tx,request.recordId,BigInt(user.id));
      }else if(request.module==="PURCHASE_BILL"){
        const bill=await tx.purchaseBill.findUnique({where:{id:request.recordId},select:{billDate:true,approvalStatus:true,isLocked:true}});
        if(!bill)throw new ApiError(404,"NOT_FOUND");
        transactionDate=bill.billDate;
        await assertPeriodOpen(tx,request.companyId,transactionDate);
        await tx.purchaseBill.update({where:{id:request.recordId},data:{approvalStatus:"APPROVED"}});
        await tx.purchaseBill.update({where:{id:request.recordId},data:{isLocked:true}});
        await postBill(tx,request.recordId,BigInt(user.id));
      }else if(request.module==="PARTY_PAYMENT"){
        const payment=await tx.partyPayment.findUnique({where:{id:request.recordId},select:{id:true,paymentDate:true,approvalStatus:true,direction:true,amount:true,companyId:true,supplierId:true,creditCustomerId:true}});
        if(!payment)throw new ApiError(404,"NOT_FOUND");
        transactionDate=payment.paymentDate;
        await assertPeriodOpen(tx,request.companyId,transactionDate);
        await applyPendingPaymentAllocations(tx, request, payment);
        await tx.partyPayment.update({where:{id:request.recordId},data:{approvalStatus:"APPROVED"}});
        await postPartyPayment(tx,request.recordId,BigInt(user.id));
      }else{
        throw new ApiError(409,"INVALID_APPROVAL_TRANSITION");
      }
      const updated=await tx.approvalRequest.update({where:{id},data:{status:"APPROVED",adminDecidedById:BigInt(user.id),adminDecidedAt:new Date(),currentStep:3}});
      await tx.approvalActionLog.create({data:{requestId:id,actorId:BigInt(user.id),actorRoleCode:"FULL_ACCESS_ADMIN",action:"ADMIN_APPROVED",comment:null}});
      await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"approval_requests",recordId:id,action:"APPR_APPROVE",newValuesJson:{module:request.module,status:"APPROVED",transactionDate:transactionDate.toISOString()}}});
      return updated;
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:60000});
    return jsonResponse(row);
  }catch(error){return apiError(error);}
}
