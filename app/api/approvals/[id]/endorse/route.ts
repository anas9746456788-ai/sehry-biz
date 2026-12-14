import { ApiError, apiError, assertSameOrigin } from "@/lib/api";
import { assertCompanyAccess, parseId, requireFinanceAccess } from "@/lib/auth";
import { approvalTransition } from "@/lib/approvals";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function POST(request: Request, context:{params:Promise<{id:string}>}) {
  try {
    assertSameOrigin(request);
    const user=await requireFinanceAccess();
    if (user.role !== "ACCOUNTANT") throw new ApiError(403,"ACCOUNTANT_ACTION_REQUIRED");
    const id=parseId((await context.params).id);
    if(!id) throw new ApiError(404,"NOT_FOUND");
    const body=await request.json().catch(()=>({}));
    const comment=body && typeof body==="object" && typeof (body as Record<string,unknown>).comment==="string" ? (body as Record<string,string>).comment.slice(0,500) : null;
    const row=await prisma.$transaction(async(tx)=>{
      const request=await tx.approvalRequest.findUnique({where:{id}});
      if(!request)throw new ApiError(404,"NOT_FOUND");
      assertCompanyAccess(user,request.companyId);
      if(request.status!=="PENDING_ACCOUNTANT")throw new ApiError(409,"INVALID_APPROVAL_TRANSITION");
      const status=approvalTransition(request.status,"ENDORSE","ACCOUNTANT");
      const updated=await tx.approvalRequest.update({where:{id},data:{status,accountantReviewedById:BigInt(user.id),accountantReviewedAt:new Date(),currentStep:2}});
      await tx.approvalActionLog.create({data:{requestId:id,actorId:BigInt(user.id),actorRoleCode:"ACCOUNTANT",action:"ACCOUNTANT_ENDORSED",comment}});
      await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"approval_requests",recordId:id,action:"APPR_ENDORSE",newValuesJson:{status}}});
      return updated;
    });
    return jsonResponse(row);
  } catch(error){return apiError(error);}
}
