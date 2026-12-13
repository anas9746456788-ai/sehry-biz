import { connection } from "next/server";
import { apiError } from "@/lib/api";
import { requireFinanceAccess, scopedCompanyId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET() {
  await connection();
  try {
    const scoped = scopedCompanyId(await requireFinanceAccess());
    const [companies, employees] = await Promise.all([
      prisma.company.findMany({ where: { status: "ACTIVE", ...(scoped ? { id: scoped } : {}) }, select: { id: true, companySlot: true, nameEn: true, nameAr: true }, orderBy: { companySlot: "asc" } }),
      prisma.employee.findMany({
        where: { employmentStatus: "ACTIVE", approvalStatus: "APPROVED", shop: { status: "ACTIVE", company: { status: "ACTIVE" }, ...(scoped ? { companyId: scoped } : {}) } },
        select: { id: true, empCode: true, nameEn: true, nameAr: true, gosiApplicable: true, basicSalary: true, housingAllowance: true,
          shop: { select: { id: true, nameEn: true, nameAr: true, companyId: true } } },
        orderBy: { empCode: "asc" },
      }),
    ]);
    return jsonResponse({ companies, employees: employees.map(({ basicSalary, housingAllowance, ...employee }) => ({
      ...employee, basicAndHousing: basicSalary.plus(housingAllowance).toFixed(2),
    })) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
