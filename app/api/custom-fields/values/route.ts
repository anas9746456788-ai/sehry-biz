import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, getAuthorizedShopIds, parseId, requireAuth, type SessionUser } from "@/lib/auth";
import { authorizeCustomFieldTarget, isCustomFieldEntityType, loadCustomFieldTarget } from "@/lib/custom-field-access";
import { assertPeriodOpen } from "@/lib/fiscal-period";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

async function managerShopIds(user: SessionUser): Promise<bigint[] | null> {
  return user.role === "SHOP_MANAGER" ? getAuthorizedShopIds(BigInt(user.id)) : null;
}

export async function GET(request: Request) {
  try {
    const user=await requireAuth();
    const q=new URL(request.url).searchParams;
    const companyIdParam=q.get("companyId"),entityType=q.get("entityType"),entityIdParam=q.get("entityId");
    const targetId=entityIdParam?parseId(entityIdParam):null;
    if(!companyIdParam||!isCustomFieldEntityType(entityType)||!targetId||!/^[1-9]\d*$/.test(companyIdParam))throw new ApiError(400,"INVALID_INPUT");
    const companyId=BigInt(companyIdParam),entityId=targetId.toString();
    if(user.role==="ACCOUNTANT")assertCompanyAccess(user,companyId);
    if(user.role==="SHOP_MANAGER"&&!["SHOP","EXPENSE"].includes(entityType))throw new ApiError(403,"ACCESS_DENIED");
    authorizeCustomFieldTarget(user,await loadCustomFieldTarget(prisma,entityType,targetId),companyId,await managerShopIds(user),false);
    const rows=await prisma.customFieldValue.findMany({where:{entityType,entityId,definition:{companyId,isActive:true}},include:{definition:true},orderBy:{definition:{sortOrder:"asc"}}});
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
    const targetId=typeof b.entityId==="string"?parseId(b.entityId):null;
    if(typeof b.companyId!=="string"||!/^[1-9]\d*$/.test(b.companyId)||!isCustomFieldEntityType(b.entityType)||!targetId||!b.values||typeof b.values!=="object")throw new ApiError(400,"INVALID_INPUT");
    const companyId=BigInt(b.companyId),entityType=b.entityType,entityId=targetId.toString();
    if(user.role==="SHOP_MANAGER"&&entityType!=="EXPENSE")throw new ApiError(403,"ACCESS_DENIED");
    if(user.role==="ACCOUNTANT")assertCompanyAccess(user,companyId);
    if(user.role==="ACCOUNTANT"&&["EMPLOYEE","SHOP"].includes(entityType))throw new ApiError(403,"ACCESS_DENIED");
    const values=b.values as Record<string,string>;
    const shopIds=await managerShopIds(user);
    const result=await prisma.$transaction(async(tx)=>{
      const target=authorizeCustomFieldTarget(user,await loadCustomFieldTarget(tx,entityType,targetId,true),companyId,shopIds,true);
      if(target.periodDate&&target.companyId!==null)await assertPeriodOpen(tx,target.companyId,target.periodDate);
      const defs=await tx.customFieldDefinition.findMany({where:{companyId,entityType,isActive:true}});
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
        await tx.customFieldValue.upsert({where:{definitionId_entityId:{definitionId:def.id,entityId}},update:{valueText:value??null},create:{definitionId:def.id,entityType:def.entityType,entityId,valueText:value??null}});
      }
      await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"custom_field_values",recordId:targetId,action:"CUSTOM_FIELD_SAVE",newValuesJson:{entityType,entityId}}});
      return {saved:true};
    });
    return jsonResponse(result);
  }catch(error){return apiError(error);}
}
