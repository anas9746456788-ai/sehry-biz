import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { money } from "@/lib/staff-ledger";

type PayrollInput = {
  basicSalary: string;
  housingAllowance: string;
  transportAllowance: string;
  otherAllowances: string;
  overtimeHours: string;
  actualHourlyWage: string;
  basicHourlyWage: string;
  dailyWage: string;
  gosiContributionBase: string;
  gosiRatePercent: string;
  unpaidLeaveDeduction: string;
  advanceDeduction: string;
  statutoryDeductionArt91: string;
  otherDeductions: string;
};

function hours(value: string): Prisma.Decimal {
  if (!/^\d{1,4}(?:\.\d{1,2})?$/.test(value)) throw new ApiError(400, "INVALID_OVERTIME");
  return new Prisma.Decimal(value);
}

function wageRate(value: string): Prisma.Decimal {
  if (!/^\d{1,13}(?:\.\d{1,6})?$/.test(value)) throw new ApiError(400, "INVALID_WAGE_RATE");
  return new Prisma.Decimal(value);
}

function contributionRate(value: string): Prisma.Decimal {
  if (!/^\d{1,3}(?:\.\d{1,4})?$/.test(value)) throw new ApiError(400, "INVALID_GOSI_RATE");
  const rate = new Prisma.Decimal(value);
  if (rate.gt(100)) throw new ApiError(400, "INVALID_GOSI_RATE");
  return rate;
}

export function calculatePayroll(input: PayrollInput) {
  const basicSalary = money(input.basicSalary);
  const housingAllowance = money(input.housingAllowance);
  const transportAllowance = money(input.transportAllowance);
  const otherAllowances = money(input.otherAllowances);
  const overtimeHours = hours(input.overtimeHours);
  const actualHourlyWage = wageRate(input.actualHourlyWage);
  const basicHourlyWage = wageRate(input.basicHourlyWage);
  const dailyWage = wageRate(input.dailyWage);
  const gosiContributionBase = money(input.gosiContributionBase);
  const gosiRatePercent = contributionRate(input.gosiRatePercent);
  const gosiDeduction = gosiContributionBase.mul(gosiRatePercent).div(100).toDecimalPlaces(2);
  const unpaidLeaveDeduction = money(input.unpaidLeaveDeduction);
  const advanceDeduction = money(input.advanceDeduction);
  const statutoryDeductionArt91 = money(input.statutoryDeductionArt91);
  const otherDeductions = money(input.otherDeductions);
  const overtimePay = actualHourlyWage.plus(basicHourlyWage.mul("0.5")).mul(overtimeHours).toDecimalPlaces(2);
  const grossSalary = basicSalary.plus(housingAllowance).plus(transportAllowance).plus(otherAllowances).plus(overtimePay);
  const totalDeductions = gosiDeduction.plus(unpaidLeaveDeduction).plus(advanceDeduction).plus(statutoryDeductionArt91).plus(otherDeductions);

  const maximum = new Prisma.Decimal("9999999999999.99");
  if ([overtimePay, grossSalary, gosiDeduction, totalDeductions].some((amount) => amount.gt(maximum))) throw new ApiError(400, "AMOUNT_TOO_LARGE");
  if (overtimeHours.gt(0) && (actualHourlyWage.lte(0) || basicHourlyWage.lte(0))) throw new ApiError(400, "INVALID_OVERTIME");
  if (statutoryDeductionArt91.gt(dailyWage.mul(5))) throw new ApiError(400, "DAMAGE_DEDUCTION_LIMIT");
  if (advanceDeduction.gt(grossSalary.mul("0.1"))) throw new ApiError(400, "ADVANCE_DEDUCTION_LIMIT");
  if (totalDeductions.gt(grossSalary.mul("0.5"))) throw new ApiError(400, "TOTAL_DEDUCTION_LIMIT");

  return {
    basicSalary, housingAllowance, transportAllowance, otherAllowances, overtimePay, grossSalary,
    gosiDeduction, unpaidLeaveDeduction, advanceDeduction, statutoryDeductionArt91, otherDeductions,
    totalDeductions, netSalary: grossSalary.minus(totalDeductions),
  };
}
