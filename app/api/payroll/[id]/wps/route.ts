import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, requireFinanceAccess } from "@/lib/auth";
import { validSaudiIban } from "@/lib/payroll-wps";
import { prisma } from "@/lib/prisma";
import { salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { bodyObject } from "@/lib/staff-ledger";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const input = bodyObject(await readJson(request));
    if (input.confirmCurrentBankDetails !== true) throw new ApiError(400, "CONFIRMATION_REQUIRED");
    const id = salesId((await params).id);
    const run = await prisma.payrollRun.findUnique({ where: { id }, select: { companyId: true, status: true, payMonth: true, payDate: true,
      company: { select: { nameEn: true, nameAr: true } },
      salarySlips: { where: { paymentMethod: "WPS_BANK" }, orderBy: { id: "asc" }, select: {
        basicSalary: true, housingAllowance: true, transportAllowance: true, otherAllowances: true, overtimePay: true,
        totalDeductions: true, netSalary: true, gosiWageBase:true,gosiEmployeeShare:true,gosiEmployerShare:true,
        employee: { select: { empCode: true, nameEn: true, nameAr: true, nationalIdNo: true, bankIban: true,
          bank: { select: { nameEn: true, nameAr: true, wpsBankCode: true } } } },
      } } } });
    if (!run) throw new ApiError(404, "NOT_FOUND");
    assertCompanyAccess(user, run.companyId);
    if (run.status !== "APPROVED") throw new ApiError(409, "PAYROLL_NOT_APPROVED");
    if (!run.salarySlips.length) throw new ApiError(409, "NO_BANK_EMPLOYEES");
    const config = await prisma.companyPayrollConfig.findUnique({ where: { companyId: run.companyId } });
    const invalid = run.salarySlips.filter(({ employee }) => !employee.nationalIdNo || !/^\d{10}$/.test(employee.nationalIdNo) ||
      !employee.bankIban || !validSaudiIban(employee.bankIban) || !employee.bank?.wpsBankCode);
    const formulaInvalid = run.salarySlips.filter((slip) => {
      const basic=slip.basicSalary, housing=slip.housingAllowance, other=slip.otherAllowances.plus(slip.transportAllowance).plus(slip.overtimePay);
      return slip.netSalary.lte(0) || !basic.plus(housing).plus(other).minus(slip.totalDeductions).equals(slip.netSalary);
    });
    if (invalid.length || formulaInvalid.length) return Response.json({ error: "INCOMPLETE_BANK_DETAILS",
      employees: [...new Map([...invalid,...formulaInvalid].map((row)=>[row.employee.empCode,row.employee])).values()].map((employee)=>({empCode:employee.empCode,nameEn:employee.nameEn,nameAr:employee.nameAr})) },
    { status: 409, headers: { "Cache-Control": "no-store" } });
    return jsonResponse({ ...run, payrollConfig: config ?? null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
