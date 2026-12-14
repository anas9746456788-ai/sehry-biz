import { apiError } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    await requireAdmin();
    const companyIdParam = new URL(request.url).searchParams.get("companyId");
    const where = companyIdParam && /^[1-9]\d*$/.test(companyIdParam) ? { companyId: BigInt(companyIdParam) } : {};
    const rows=await prisma.dataImportJob.findMany({where,orderBy:[{createdAt:"desc"},{id:"desc"}],take:100,include:{importedBy:{select:{fullName:true}}}});
    return jsonResponse(rows);
  }catch(error){return apiError(error);}
}
import { connection } from "next/server";
