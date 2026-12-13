import { connection } from "next/server";
import { apiError } from "@/lib/api";
import { requireFinanceAccess, scopedCompanyId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET() {
  await connection();
  try {
    const scoped = scopedCompanyId(await requireFinanceAccess());
    const [employees, vehicles] = await Promise.all([
      prisma.employee.findMany({
        where: scoped ? { shop: { companyId: scoped } } : {},
        select: { id: true, empCode: true, nameEn: true, nameAr: true, shop: { select: { companyId: true } } },
        orderBy: { empCode: "asc" },
      }),
      prisma.vehicle.findMany({
        where: scoped ? { companyId: scoped } : {},
        select: { id: true, vehicleCode: true, numberPlateEn: true, numberPlateAr: true, companyId: true },
        orderBy: { vehicleCode: "asc" },
      }),
    ]);
    return jsonResponse({ employees, vehicles }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
