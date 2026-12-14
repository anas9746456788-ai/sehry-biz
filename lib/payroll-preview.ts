import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { calculatePayroll } from "@/lib/payroll-calculation";
import { salesId } from "@/lib/sales";
import { serializeForJson } from "@/lib/serialize";
import { bodyObject } from "@/lib/staff-ledger";
import { calculateGosi } from "@/lib/gosi";

function requiredString(value: unknown): string {
  if (typeof value !== "string" || !value) throw new ApiError(400, "INVALID_INPUT");
  return value;
}

export function parsePayrollPreview(raw: unknown) {
  const body = bodyObject(raw);
  if (body.confirmCurrentData !== true) throw new ApiError(400, "CURRENT_DATA_CONFIRMATION_REQUIRED");
  const companyId = salesId(requiredString(body.companyId));
  const month = requiredString(body.month);
  if (!/^(?:19\d\d|20\d\d|21\d\d)-(?:0[1-9]|1[0-2])$/.test(month)) throw new ApiError(400, "INVALID_DATE");
  const start = new Date(`${month}-01T00:00:00.000Z`);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  if (!Array.isArray(body.entries) || body.entries.length === 0 || body.entries.length > 2000) throw new ApiError(400, "INVALID_INPUT");
  const entries = body.entries.map((entry: unknown) => {
    const item = bodyObject(entry);
    return {
      employeeId: salesId(requiredString(item.employeeId)),
      overtimeHours: requiredString(item.overtimeHours),
      actualHourlyWage: requiredString(item.actualHourlyWage),
      basicHourlyWage: requiredString(item.basicHourlyWage),
      dailyWage: requiredString(item.dailyWage),
      gosiContributionBase: typeof item.gosiContributionBase === "string" ? item.gosiContributionBase : "0",
      gosiRatePercent: typeof item.gosiRatePercent === "string" ? item.gosiRatePercent : "0",
      advanceDeduction: requiredString(item.advanceDeduction),
      statutoryDeductionArt91: requiredString(item.statutoryDeductionArt91),
      otherDeductions: requiredString(item.otherDeductions),
    };
  });
  if (new Set(entries.map((entry) => entry.employeeId)).size !== entries.length) throw new ApiError(400, "DUPLICATE_EMPLOYEE");
  return { companyId, start, end, entries };
}

export async function buildPayrollPreview(tx: Prisma.TransactionClient, input: ReturnType<typeof parsePayrollPreview>) {
  const { companyId, start, end, entries } = input;
  const ids = entries.map((entry) => entry.employeeId);
  const [company, shops, employees, advances, payrollConfig] = await Promise.all([
    tx.company.findUnique({ where: { id: companyId }, select: { id: true, nameEn: true, nameAr: true, status: true } }),
    tx.shop.findMany({ where: { companyId }, select: { id: true } }),
    tx.employee.findMany({
      where: { id: { in: ids }, shop: { companyId, status: "ACTIVE" }, employmentStatus: "ACTIVE", approvalStatus: "APPROVED" },
      select: { id: true, empCode: true, nameEn: true, nameAr: true, shopId: true, basicSalary: true, housingAllowance: true,
        transportAllowance: true, otherAllowances: true, gosiApplicable: true, gosiExcluded: true, isSaudiNational: true,
        gosiWageOverride: true, paymentMethod: true, extEmployerName: true, careOfDetails: true },
    }),
    tx.salaryAdvance.groupBy({
      by: ["empId"], where: { empId: { in: ids }, companyId, advanceDate: { lt: end }, status: "OPEN" },
      _sum: { remainingBalance: true },
    }),
    tx.companyPayrollConfig.findUnique({ where: { companyId } }),
  ]);
  if (!company || company.status !== "ACTIVE") throw new ApiError(400, "INVALID_COMPANY");
  if (employees.length !== ids.length) throw new ApiError(400, "INVALID_EMPLOYEE");
  const leaves = await tx.employeeLeave.groupBy({
    by: ["empId"], where: { empId: { in: ids }, shopId: { in: shops.map((shop) => shop.id) },
      leaveType: "UNPAID", leaveDate: { gte: start, lt: end } },
    _sum: { deductionAmount: true },
  });
  const employeesById = new Map(employees.map((employee) => [employee.id, employee]));
  const leavesById = new Map(leaves.map((leave) => [leave.empId, leave._sum.deductionAmount ?? new Prisma.Decimal(0)]));
  const advancesById = new Map(advances.map((advance) => [advance.empId, advance._sum.remainingBalance ?? new Prisma.Decimal(0)]));
  const rows = entries.map((entry) => {
    const employee = employeesById.get(entry.employeeId);
    if (!employee) throw new ApiError(400, "INVALID_EMPLOYEE");
    const gosiConfig = {
      saudiEmployeeGosiRate: payrollConfig?.saudiEmployeeGosiRate ?? new Prisma.Decimal("9.75"),
      saudiEmployerGosiRate: payrollConfig?.saudiEmployerGosiRate ?? new Prisma.Decimal("11.75"),
      nonSaudiEmployerGosiRate: payrollConfig?.nonSaudiEmployerGosiRate ?? new Prisma.Decimal("2.00"),
      gosiWageCap: payrollConfig?.gosiWageCap ?? new Prisma.Decimal("45000"),
    };
    const gosi = calculateGosi({
      gosiExcluded: employee.gosiExcluded || !employee.gosiApplicable,
      isSaudiNational: employee.isSaudiNational,
      gosiWageOverride: employee.gosiWageOverride,
      basicSalary: employee.basicSalary,
      housingAllowance: employee.housingAllowance,
      config: gosiConfig,
    });
    const employeeGosiRate = employee.isSaudiNational && !gosi.gosiWageBase.isZero()
      ? gosiConfig.saudiEmployeeGosiRate : new Prisma.Decimal(0);
    const values = calculatePayroll({
      ...entry, basicSalary: employee.basicSalary.toFixed(2), housingAllowance: employee.housingAllowance.toFixed(2),
      transportAllowance: employee.transportAllowance.toFixed(2), otherAllowances: employee.otherAllowances.toFixed(2),
      gosiContributionBase: gosi.gosiWageBase.toFixed(2),
      gosiRatePercent: employeeGosiRate.toFixed(2),
      unpaidLeaveDeduction: (leavesById.get(employee.id) ?? new Prisma.Decimal(0)).toFixed(2),
    });
    if (!employee.gosiApplicable && (!new Prisma.Decimal(entry.gosiContributionBase).isZero() ||
      !new Prisma.Decimal(entry.gosiRatePercent).isZero())) throw new ApiError(400, "GOSI_NOT_APPLICABLE");
    const outstandingAdvance = advancesById.get(employee.id) ?? new Prisma.Decimal(0);
    if (values.advanceDeduction.gt(outstandingAdvance)) throw new ApiError(400, "ADVANCE_EXCEEDS_BALANCE");
    return { employee: { id: employee.id, empCode: employee.empCode, nameEn: employee.nameEn, nameAr: employee.nameAr,
      shopId: employee.shopId, paymentMethod: employee.paymentMethod, extEmployerName: employee.extEmployerName, careOfDetails: employee.careOfDetails },
      outstandingAdvance,
      gosiWageBase: gosi.gosiWageBase,
      gosiEmployeeShare: gosi.gosiEmployeeShare,
      gosiEmployerShare: gosi.gosiEmployerShare,
      ...values,
      gosiDeduction: gosi.gosiEmployeeShare,
      totalDeductions: gosi.gosiEmployeeShare.plus(values.unpaidLeaveDeduction).plus(values.advanceDeduction).plus(values.statutoryDeductionArt91).plus(values.otherDeductions),
      netSalary: values.grossSalary.minus(gosi.gosiEmployeeShare).minus(values.unpaidLeaveDeduction).minus(values.advanceDeduction).minus(values.statutoryDeductionArt91).minus(values.otherDeductions),
    };
  });
  return { company: { id: company.id, nameEn: company.nameEn, nameAr: company.nameAr }, month: start,
    salaryBasis: "CURRENT_EMPLOYEE_RECORD", advanceBalanceBasis: "CURRENT_BALANCE", rows };
}

export function payrollPreviewFingerprint(input: ReturnType<typeof parsePayrollPreview>, preview: Awaited<ReturnType<typeof buildPayrollPreview>>) {
  return createHash("sha256").update(JSON.stringify(serializeForJson({ input, preview }))).digest("hex");
}
