import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  try {
    const user=await requireAuth();
    const q=new URL(request.url).searchParams;
    const companyIdParam=q.get("companyId"),entityType=q.get("entityType"),entityId=q.get("entityId");
    if(!companyIdParam||!entityType||!entityId||!/^[1-9]\d*$/.test(companyIdParam))throw new ApiError(400,"INVALID_INPUT");
    const companyId=BigInt(companyIdParam);
    if(user.role==="ACCOUNTANT")assertCompanyAccess(user,companyId);
    if(user.role==="SHOP_MANAGER"&&!["SHOP","EXPENSE"].includes(entityType))throw new ApiError(403,"ACCESS_DENIED");
    const rows=await prisma.customFieldValue.findMany({where:{entityType:entityType as "EMPLOYEE"|"SHOP"|"SUPPLIER"|"CREDIT_CUSTOMER"|"BILL"|"EXPENSE"|"CREDIT_INVOICE",entityId,definition:{companyId,isActive:true}},include:{definition:true},orderBy:{definition:{sortOrder:"asc"}}});
    return jsonResponse(rows);
  }catch(error){return apiError(error);}
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user=await requireAuth();
    const body=await readJson(request);
    if(!body||typeof body!=="object"||Array.isArray(body))throw new ApiError(400,"INVALID_INPUT");
    const b=body as Record<string,unknown>;
    if(typeof b.companyId!=="string"||!/^[1-9]\d*$/.test(b.companyId)||typeof b.entityType!=="string"||typeof b.entityId!=="string"||!b.values||typeof b.values!=="object")throw new ApiError(400,"INVALID_INPUT");
    const companyId=BigInt(b.companyId);
    if(user.role==="SHOP_MANAGER"&&b.entityType!=="EXPENSE")throw new ApiError(403,"ACCESS_DENIED");
    if(user.role==="ACCOUNTANT")assertCompanyAccess(user,companyId);
    if(user.role==="ACCOUNTANT"&&["EMPLOYEE","SHOP"].includes(b.entityType))throw new ApiError(403,"ACCESS_DENIED");
    const values=b.values as Record<string,string>;
    const result=await prisma.$transaction(async(tx)=>{
      const defs=await tx.customFieldDefinition.findMany({where:{companyId,entityType:b.entityType as "EMPLOYEE"|"SHOP"|"SUPPLIER"|"CREDIT_CUSTOMER"|"BILL"|"EXPENSE"|"CREDIT_INVOICE",isActive:true}});
      for(const def of defs){
        const value=values[def.fieldKey];
        if(def.isRequired&&(value===undefined||value===null||value===""))throw new ApiError(400,"CUSTOM_FIELD_REQUIRED");
        if(def.fieldType==="NUMBER"&&value!==undefined&&value!==""&&!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value))throw new ApiError(400,"CUSTOM_FIELD_INVALID");
        if(def.fieldType==="DATE"&&value!==undefined&&value!==""&&!/^\d{4}-\d{2}-\d{2}$/.test(value))throw new ApiError(400,"CUSTOM_FIELD_INVALID");
        if(def.fieldType==="BOOLEAN"&&value!==undefined&&value!==""&&!["true","false","yes","no","1","0"].includes(value.toLowerCase()))throw new ApiError(400,"CUSTOM_FIELD_INVALID");
        if(def.fieldType==="SELECT"&&value){
          const options=def.optionsJson;
          if(Array.isArray(options)&&!options.map(String).includes(value))throw new ApiError(400,"CUSTOM_FIELD_INVALID");
        }
        await tx.customFieldValue.upsert({where:{definitionId_entityId:{definitionId:def.id,entityId:b.entityId as string}},update:{valueText:value??null},create:{definitionId:def.id,entityType:def.entityType,entityId:b.entityId as string,valueText:value??null}});
      }
      await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"custom_field_values",recordId:BigInt(b.entityId as string),action:"CUSTOM_FIELD_SAVE",newValuesJson:{entityType:b.entityType as string,entityId:b.entityId as string}}});
      return {saved:true};
    });
    return jsonResponse(result);
  }catch(error){return apiError(error);}
}
