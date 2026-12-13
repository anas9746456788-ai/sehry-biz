import { connection } from "next/server";
import { apiError } from "@/lib/api";
import { requireAuth, scopedCompanyId, visibleCompanies } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET() {
  await connection();
  try {
    const user = await requireAuth(), manager = user.role === "SHOP_MANAGER";
    const shops = await prisma.shop.findMany({
      where: manager ? { userAssignments: { some: { userId: BigInt(user.id) } } } : scopedCompanyId(user) ? { companyId: scopedCompanyId(user)! } : {},
      select: { id: true, shopCode: true, nameEn: true, nameAr: true, status: true,
        ...(manager ? {} : { company: { select: { companySlot: true } } }) }, orderBy: { shopCode: "asc" },
    });
    const companies = manager ? [] : await prisma.company.findMany({ select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true }, orderBy: { companySlot: "asc" } });
    return jsonResponse({ shops, companies: visibleCompanies(user, companies) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
