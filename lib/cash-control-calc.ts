import { Prisma } from "@prisma/client";

export type CashVarianceStatus = "MATCHED" | "SHORTAGE" | "OVERAGE";
const D = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value);
const amountPattern = /^\d{1,13}(?:\.\d{1,2})?$/;

export function isCashAmount(value: string) {
  return amountPattern.test(value);
}

export function expectedCash(counterCash: Prisma.Decimal.Value, branchCashExpenses: Prisma.Decimal.Value) {
  return D(counterCash).minus(branchCashExpenses).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function cashVarianceStatus(variance: Prisma.Decimal.Value | null | undefined): CashVarianceStatus | null {
  if (variance === null || variance === undefined) return null;
  const value = D(variance);
  return value.isZero() ? "MATCHED" : value.isNegative() ? "SHORTAGE" : "OVERAGE";
}

/** Variance = actual counted − expected. Negative is a shortage, positive an overage. */
export function calculateCashVariance(actualCounted: Prisma.Decimal.Value | null | undefined, expected: Prisma.Decimal.Value) {
  if (actualCounted === null || actualCounted === undefined || actualCounted === "") return { variance: null, status: null };
  const actual = D(actualCounted);
  if (actual.isNegative()) throw new Error("INVALID_CASH_COUNT");
  const variance = actual.minus(expected).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return { variance, status: cashVarianceStatus(variance) };
}

export function varianceNoteRequired(variance: Prisma.Decimal.Value | null | undefined) {
  return variance !== null && variance !== undefined && !D(variance).isZero();
}

export function branchCashInHand(input: {
  counterCash: Prisma.Decimal.Value; codCashHandover: Prisma.Decimal.Value; branchCashExpenses: Prisma.Decimal.Value;
  verifiedDeposits: Prisma.Decimal.Value; netVariance: Prisma.Decimal.Value;
}) {
  return D(input.counterCash).plus(input.codCashHandover).minus(input.branchCashExpenses)
    .minus(input.verifiedDeposits).plus(input.netVariance).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export const cashVarianceLabels: Record<CashVarianceStatus, [string, string]> = {
  MATCHED: ["Matched", "مطابق"], SHORTAGE: ["Shortage", "عجز"], OVERAGE: ["Overage", "زيادة"],
};

export const cashDepositStatusLabels: Record<"SUBMITTED" | "VERIFIED" | "REJECTED", [string, string]> = {
  SUBMITTED: ["Pending verification", "بانتظار التحقق"], VERIFIED: ["Verified", "تم التحقق"], REJECTED: ["Rejected", "مرفوض"],
};
