import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function PATCH(request: Request, context:{params:Promise<{id:string}>}) {
  try {
    assertSameOrigin(request);
    const user=await requireAdmin();
    const id=parseId((await context.params).id);
    if(!id)throw new ApiError(404,"NOT_FOUND");
    const b=await readJson(request);
    if(!b||typeof b!=="object"||Array.isArray(b))throw new ApiError(400,"INVALID_INPUT");
    const body=b as Record<string,unknown>;
    const row=await prisma.$transaction(async(tx)=>{
      const existing=await tx.customFieldDefinition.findUnique({where:{id}});
      if(!existing)throw new ApiError(404,"NOT_FOUND");
      const updated=await tx.customFieldDefinition.update({where:{id},data:{
        ...(typeof body.labelEn==="string"?{labelEn:body.labelEn.trim().slice(0,150)}:{}),
        ...(typeof body.labelAr==="string"?{labelAr:body.labelAr.trim().slice(0,150)}:{}),
        ...(typeof body.isRequired==="boolean"?{isRequired:body.isRequired}:{}),
        ...(typeof body.isActive==="boolean"?{isActive:body.isActive}:{}),
        ...(typeof body.sortOrder==="number"?{sortOrder:body.sortOrder}:{}),
      }});
      await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"custom_field_definitions",recordId:id,
        action:"CUSTOM_FIELD_SAVE",newValuesJson:{sortOrder:updated.sortOrder,isActive:updated.isActive}}});
      return updated;
    });
    return jsonResponse(row);
  }catch(error){return apiError(error);}
}
