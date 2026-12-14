import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";
import { assertCompanyAccess, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const q = new URL(request.url).searchParams;
    const companyIdParam = q.get("companyId"), month = q.get("month");
    if (!companyIdParam || !/^[1-9]\d*$/.test(companyIdParam) || !month || !/^\d{4}-\d{2}$/.test(month)) throw new ApiError(400, "INVALID_INPUT");
    const companyId = BigInt(companyIdParam);
    assertCompanyAccess(user, companyId);
    const payMonth = new Date(`${month}-01T00:00:00.000Z`);
    const run = await prisma.payrollRun.findFirst({
      where: { companyId, payMonth, status: "APPROVED" },
      include: { salarySlips: { include: { employee: { select: { empCode:true, nameEn:true, nameAr:true, isSaudiNational:true } } }, orderBy: { id:"asc" } } },
    });
    if (!run) return jsonResponse({ rows:[], totals:{ wage:"0.00", employee:"0.00", employer:"0.00" } });
    const rows = run.salarySlips.map((slip) => ({
      employee: slip.employee,
      wageBase: slip.gosiWageBase.toFixed(2),
      employeeShare: slip.gosiEmployeeShare.toFixed(2),
      employerShare: slip.gosiEmployerShare.toFixed(2),
    }));
    const wage = run.salarySlips.reduce((sum, row) => sum.plus(row.gosiWageBase), new Prisma.Decimal(0));
    const employee = run.salarySlips.reduce((sum, row) => sum.plus(row.gosiEmployeeShare), new Prisma.Decimal(0));
    const employer = run.salarySlips.reduce((sum, row) => sum.plus(row.gosiEmployerShare), new Prisma.Decimal(0));
    return jsonResponse({ rows, totals:{ wage:wage.toFixed(2), employee:employee.toFixed(2), employer:employer.toFixed(2) } });
  } catch (error) { return apiError(error); }
}
import { connection } from "next/server";
