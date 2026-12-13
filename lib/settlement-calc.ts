import { Prisma } from "@prisma/client";

export function settlementProgress(netReceivable: Prisma.Decimal.Value, settledAmount: Prisma.Decimal.Value, allocation: Prisma.Decimal.Value) {
  const net = new Prisma.Decimal(netReceivable), old = new Prisma.Decimal(settledAmount), amount = new Prisma.Decimal(allocation);
  if (!amount.isFinite() || !amount.gt(0) || !amount.equals(amount.toDecimalPlaces(2))) throw new Error("INVALID_SETTLEMENT_AMOUNT");
  const next = old.plus(amount);
  if (next.gt(net)) throw new Error("OVER_SETTLEMENT");
  return { settledAmount: next, settlementStatus: next.equals(net) ? "SETTLED" as const : "PARTIAL" as const };
}

export function settlementTotals(allocations: Prisma.Decimal.Value[], feeValue: Prisma.Decimal.Value) {
  const grossSettledAmount = allocations.reduce<Prisma.Decimal>((sum, value) => sum.plus(value), new Prisma.Decimal(0));
  const feeAdjustment = new Prisma.Decimal(feeValue);
  if (!grossSettledAmount.gt(0) || grossSettledAmount.gt("9999999999999.99") ||
    !feeAdjustment.isFinite() || feeAdjustment.lt(0) || feeAdjustment.gt(grossSettledAmount) ||
    !feeAdjustment.equals(feeAdjustment.toDecimalPlaces(2))) throw new Error("INVALID_SETTLEMENT_AMOUNT");
  return { grossSettledAmount, feeAdjustment, netReceivedAmount: grossSettledAmount.minus(feeAdjustment) };
}
