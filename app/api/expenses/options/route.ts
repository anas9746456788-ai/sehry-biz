import { connection } from "next/server";
import { apiError } from "@/lib/api";
import { requireAuth, scopedCompanyId, visibleCompanies } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET() {
  await connection();
  try {
    const user = await requireAuth(), manager = user.role === "SHOP_MANAGER";
    const [shops, categories, companies] = await Promise.all([
      prisma.shop.findMany({ where: manager ? { userAssignments: { some: { userId: BigInt(user.id) } } } : scopedCompanyId(user) ? { companyId: scopedCompanyId(user)! } : {},
        select: { id: true, shopCode: true, nameEn: true, nameAr: true, status: true, ...(manager ? {} : { companyId: true, company: { select: { companySlot: true } } }) }, orderBy: { shopCode: "asc" } }),
      prisma.expenseCategory.findMany({ where: { isActive: true }, select: { id: true, nameEn: true, nameAr: true }, orderBy: { nameEn: "asc" } }),
      manager ? Promise.resolve([]) : prisma.company.findMany({ select: { id: true, companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true }, orderBy: { companySlot: "asc" } }),
    ]);
    return jsonResponse({ shops, categories, companies: visibleCompanies(user, companies) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
