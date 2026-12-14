import { Prisma } from "@prisma/client";

export type GosiConfig = {
  saudiEmployeeGosiRate: Prisma.Decimal;
  saudiEmployerGosiRate: Prisma.Decimal;
  nonSaudiEmployerGosiRate: Prisma.Decimal;
  gosiWageCap: Prisma.Decimal;
};

export function calculateGosi(input: {
  gosiExcluded: boolean;
  isSaudiNational: boolean;
  gosiWageOverride: Prisma.Decimal | null;
  basicSalary: Prisma.Decimal;
  housingAllowance: Prisma.Decimal;
  config: GosiConfig;
}) {
  if (input.gosiExcluded) {
    return { gosiWageBase: new Prisma.Decimal(0), gosiEmployeeShare: new Prisma.Decimal(0), gosiEmployerShare: new Prisma.Decimal(0) };
  }
  const wage = input.gosiWageOverride ?? input.basicSalary.plus(input.housingAllowance);
  const gosiWageBase = Prisma.Decimal.min(wage, input.config.gosiWageCap).toDecimalPlaces(2);
  const employeeShare = input.isSaudiNational
    ? gosiWageBase.mul(input.config.saudiEmployeeGosiRate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
    : new Prisma.Decimal(0);
  const employerRate = input.isSaudiNational
    ? input.config.saudiEmployerGosiRate
    : input.config.nonSaudiEmployerGosiRate;
  const employerShare = gosiWageBase.mul(employerRate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return { gosiWageBase, gosiEmployeeShare: employeeShare, gosiEmployerShare: employerShare };
}

export function validateWpsReconciliation(input: {
  basicSalary: Prisma.Decimal;
  housingAllowance: Prisma.Decimal;
  otherAllowances: Prisma.Decimal;
  totalDeductions: Prisma.Decimal;
  netSalary: Prisma.Decimal;
}) {
  const calculated = input.basicSalary.plus(input.housingAllowance).plus(input.otherAllowances).minus(input.totalDeductions);
  return calculated.equals(input.netSalary);
}
