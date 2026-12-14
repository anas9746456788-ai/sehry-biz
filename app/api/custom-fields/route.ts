import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin, assertCompanyAccess, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const q = new URL(request.url).searchParams;
    const companyIdParam = q.get("companyId"), entityType = q.get("entityType");
    if (!companyIdParam || !/^[1-9]\d*$/.test(companyIdParam) || !entityType) throw new ApiError(400, "INVALID_INPUT");
    const companyId = BigInt(companyIdParam);
    assertCompanyAccess(user, companyId);
    if (!["EMPLOYEE","SHOP","SUPPLIER","CREDIT_CUSTOMER","BILL","EXPENSE","CREDIT_INVOICE"].includes(entityType)) throw new ApiError(400,"INVALID_INPUT");
    const rows = await prisma.customFieldDefinition.findMany({
      where: { companyId, entityType: entityType as "EMPLOYEE"|"SHOP"|"SUPPLIER"|"CREDIT_CUSTOMER"|"BILL"|"EXPENSE"|"CREDIT_INVOICE", isActive:true },
      include: { values:true }, orderBy:[{sortOrder:"asc"},{id:"asc"}],
    });
    return jsonResponse(rows);
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400,"INVALID_INPUT");
    const b = body as Record<string,unknown>;
    if (typeof b.companyId !== "string" || !/^[1-9]\d*$/.test(b.companyId) ||
        typeof b.fieldKey !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(b.fieldKey) ||
        typeof b.labelEn !== "string" || typeof b.labelAr !== "string") throw new ApiError(400,"INVALID_INPUT");
    const entityType = b.entityType as string;
    const fieldType = b.fieldType as string;
    if (!["EMPLOYEE","SHOP","SUPPLIER","CREDIT_CUSTOMER","BILL","EXPENSE","CREDIT_INVOICE"].includes(entityType)) throw new ApiError(400,"INVALID_INPUT");
    if (!["TEXT","NUMBER","DATE","SELECT","BOOLEAN"].includes(fieldType)) throw new ApiError(400,"INVALID_INPUT");
    const companyId = BigInt(b.companyId);
    const row = await prisma.$transaction(async(tx)=>{
      const def = await tx.customFieldDefinition.create({data:{
        companyId, entityType:entityType as "EMPLOYEE"|"SHOP"|"SUPPLIER"|"CREDIT_CUSTOMER"|"BILL"|"EXPENSE"|"CREDIT_INVOICE",
        fieldKey:b.fieldKey as string, labelEn:(b.labelEn as string).trim().slice(0,150), labelAr:(b.labelAr as string).trim().slice(0,150),
        fieldType:fieldType as "TEXT"|"NUMBER"|"DATE"|"SELECT"|"BOOLEAN",
        optionsJson:b.optionsJson && typeof b.optionsJson==="object"?b.optionsJson as Prisma.InputJsonValue:undefined,
        isRequired:b.isRequired===true, isActive:b.isActive!==false, sortOrder:typeof b.sortOrder==="number"?b.sortOrder:0,
      }});
      await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"custom_field_definitions",recordId:def.id,
        action:"CUSTOM_FIELD_SAVE",newValuesJson:{companyId:companyId.toString(),entityType,fieldKey:def.fieldKey}}});
      return def;
    });
    return jsonResponse(row,{status:201});
  }catch(error){return apiError(error);}
}
import { connection } from "next/server";
