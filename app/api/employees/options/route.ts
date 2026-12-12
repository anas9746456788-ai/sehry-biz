import { connection } from "next/server";
import { getAuthorizedShopIds, requireAuth } from "@/lib/auth";
import { employeeError } from "@/lib/employees";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET() {
  await connection();
  try {
    const user = await requireAuth();
    const ids = user.role === "SHOP_MANAGER" ? await getAuthorizedShopIds(BigInt(user.id)) : null;
    const [shops, nationalities, positions, departments, banks] = await Promise.all([
      prisma.shop.findMany({ where: ids ? { id: { in: ids }, userAssignments: { some: { userId: BigInt(user.id) } } } : {},
        select: { id: true, shopCode: true, nameEn: true, nameAr: true, company: { select: { companySlot: true, nameEn: true, nameAr: true } } }, orderBy: { shopCode: "asc" } }),
      prisma.nationality.findMany({ select: { id: true, nameEn: true, nameAr: true }, orderBy: { nameEn: "asc" } }),
      prisma.jobPosition.findMany({ select: { id: true, nameEn: true, nameAr: true, isActive: true }, orderBy: { nameEn: "asc" } }),
      prisma.department.findMany({ select: { id: true, nameEn: true, nameAr: true, isActive: true }, orderBy: { nameEn: "asc" } }),
      prisma.bank.findMany({ select: { id: true, nameEn: true, nameAr: true }, orderBy: { nameEn: "asc" } }),
    ]);
    return jsonResponse({ shops, nationalities, positions, departments, banks }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeError(error); }
}
