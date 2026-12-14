import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, parseId, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function POST(request: Request, context:{params:Promise<{id:string}>}) {
  try {
    assertSameOrigin(request);
    const user=await requireFinanceAccess();
    const id=parseId((await context.params).id);
    if(!id)throw new ApiError(404,"NOT_FOUND");
    const body=await readJson(request);
    if(!body||typeof body!=="object"||Array.isArray(body))throw new ApiError(400,"INVALID_INPUT");
    const reason=(body as Record<string,unknown>).rejectionReason;
    if(typeof reason!=="string"||!reason.trim()||reason.trim().length>500)throw new ApiError(400,"REJECTION_REASON_REQUIRED");
    const row=await prisma.$transaction(async(tx)=>{
      const request=await tx.approvalRequest.findUnique({where:{id}});
      if(!request)throw new ApiError(404,"NOT_FOUND");
      assertCompanyAccess(user,request.companyId);
      if(request.status==="APPROVED"||request.status==="REJECTED"||request.status==="CANCELLED")throw new ApiError(409,"DOUBLE_APPROVAL");
      const action=user.role==="FULL_ACCESS_ADMIN"?"REJECTED":"REJECTED";
      const updated=await tx.approvalRequest.update({where:{id},data:{
        status:"REJECTED",rejectionReason:reason.trim(), ...(user.role==="FULL_ACCESS_ADMIN"?{adminDecidedById:BigInt(user.id),adminDecidedAt:new Date()}:{accountantReviewedById:BigInt(user.id),accountantReviewedAt:new Date()}),
      }});
      await tx.approvalActionLog.create({data:{requestId:id,actorId:BigInt(user.id),actorRoleCode:user.role,action,comment:reason.trim()}});
      await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"approval_requests",recordId:id,action:"APPR_REJECT",newValuesJson:{reason:reason.trim()}}});
      if(request.module==="EXPENSE"){
        await tx.companyExpense.update({where:{id:request.recordId},data:{approvalStatus:"REJECTED"}});
      }else if(request.module==="PURCHASE_BILL"){
        await tx.purchaseBill.update({where:{id:request.recordId},data:{approvalStatus:"REJECTED"}});
      }else if(request.module==="PARTY_PAYMENT"){
        await tx.partyPayment.update({where:{id:request.recordId},data:{approvalStatus:"REJECTED"}});
      }
      return updated;
    });
    return jsonResponse(row);
  }catch(error){return apiError(error);}
}
