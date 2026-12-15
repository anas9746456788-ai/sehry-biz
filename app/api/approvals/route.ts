import { connection } from "next/server";
import { Prisma } from "@prisma/client";
import { apiError, ApiError } from "@/lib/api";
import { companyScopeWhere, enforceCompanyId, requireFinanceAccess, scopedCompanyId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const q = new URL(request.url).searchParams;
    const companyIdParam = q.get("companyId");
    const slotParam=q.get("scope");
    let companyId:bigint|null=null;
    if(slotParam==="slot1"||slotParam==="slot2"){
      const company=await prisma.company.findUnique({where:{companySlot:slotParam==="slot1"?1:2},select:{id:true}});
      if(company)companyId=company.id;
    }else if(companyIdParam&&/^[1-9]\d*$/.test(companyIdParam)){
      companyId=BigInt(companyIdParam);
    }
    companyId=enforceCompanyId(user,companyId) ?? null;
    const status = q.get("status");
    const moduleCode = q.get("module");
    const shopIdParam = q.get("shopId");
    const shopId = shopIdParam && /^[1-9]\d*$/.test(shopIdParam) ? BigInt(shopIdParam) : null;
    if (status && !["PENDING_ACCOUNTANT","PENDING_ADMIN","APPROVED","REJECTED","CANCELLED",""].includes(status)) throw new ApiError(400,"INVALID_FILTER");
    if (moduleCode && !["EXPENSE","PURCHASE_BILL","PARTY_PAYMENT","CREDIT_LIMIT_OVERRIDE",""].includes(moduleCode)) throw new ApiError(400,"INVALID_FILTER");
    const where: Prisma.ApprovalRequestWhereInput = {
      ...companyScopeWhere(user),
      ...(companyId ? { companyId } : {}),
      ...(status ? { status: status as "PENDING_ACCOUNTANT"|"PENDING_ADMIN"|"APPROVED"|"REJECTED"|"CANCELLED" } : {}),
      ...(moduleCode ? { module: moduleCode as "EXPENSE"|"PURCHASE_BILL"|"PARTY_PAYMENT"|"CREDIT_LIMIT_OVERRIDE" } : {}),
      ...(shopId ? { shopId } : {}),
    };
    const [rows, companies, shops] = await Promise.all([
      prisma.approvalRequest.findMany({ where, include:{ company:true, shop:true, requestedBy:{select:{fullName:true,role:{select:{roleCode:true}}}}, actions:{include:{actor:{select:{fullName:true,role:{select:{roleCode:true}}}}},orderBy:{createdAt:"asc"}} }, orderBy:[{createdAt:"desc"},{id:"desc"}], take:500 }),
      prisma.company.findMany({ where: scopedCompanyId(user) ? { id:scopedCompanyId(user)! } : {}, select:{id:true,companySlot:true,nameEn:true,nameAr:true}, orderBy:{companySlot:"asc"} }),
      prisma.shop.findMany({ where: companyId ? {companyId} : scopedCompanyId(user)?{companyId:scopedCompanyId(user)!}:{}, select:{id:true,shopCode:true,nameEn:true,nameAr:true}, orderBy:{shopCode:"asc"} }),
    ]);
    const now=new Date(), monthStart=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1));
    const [myCount,pendingAccountant,pendingAdmin,approvedMonth,pendingStaff] = await Promise.all([
      prisma.approvalRequest.count({ where:{...where,status:user.role==="ACCOUNTANT"?"PENDING_ACCOUNTANT":"PENDING_ADMIN"} }),
      prisma.approvalRequest.count({ where:{...where,status:"PENDING_ACCOUNTANT"} }),
      prisma.approvalRequest.count({ where:{...where,status:"PENDING_ADMIN"} }),
      prisma.approvalRequest.count({ where:{...where,status:"APPROVED",createdAt:{gte:monthStart}} }),
      user.role === "FULL_ACCESS_ADMIN" ? prisma.employee.count({ where: { approvalStatus: "PENDING_ADMIN_APPROVAL", ...(companyId ? { shop: { companyId } } : {}) } }) : Promise.resolve(0),
    ]);
    return jsonResponse({rows,companies,shops,kpis:{awaitingMyAction:myCount,pendingAccountant,pendingAdmin,approvedMonth,pendingStaff}}, {headers:{"Cache-Control":"no-store"}});
  } catch (error) { return apiError(error); }
}
