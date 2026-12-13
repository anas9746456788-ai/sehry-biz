import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";

export type AgingBucket = "current" | "days30" | "days60" | "days90" | "days90Plus";

export function agingBucket(dueDate: Date, asOfDate: Date): AgingBucket {
  if (dueDate >= asOfDate) return "current";
  const days = Math.floor((asOfDate.getTime() - dueDate.getTime()) / 86400000);
  if (days <= 30) return "days30";
  if (days <= 60) return "days60";
  if (days <= 90) return "days90";
  return "days90Plus";
}

export function agingTotals(items: { dueDate: Date; outstanding: Prisma.Decimal | string }[], asOfDate: Date) {
  const totals: Record<AgingBucket, Prisma.Decimal> = {
    current: new Prisma.Decimal(0), days30: new Prisma.Decimal(0), days60: new Prisma.Decimal(0),
    days90: new Prisma.Decimal(0), days90Plus: new Prisma.Decimal(0),
  };
  for (const item of items) {
    totals[agingBucket(item.dueDate, asOfDate)] = totals[agingBucket(item.dueDate, asOfDate)].plus(item.outstanding);
  }
  return totals;
}

export function soaRunningBalance(opening: Prisma.Decimal | string, entries: { date: Date; debit: Prisma.Decimal | string; credit: Prisma.Decimal | string }[]) {
  let running = new Prisma.Decimal(opening);
  return entries.map((entry) => {
    running = running.plus(entry.debit).minus(entry.credit);
    return { ...entry, runningBalance: running };
  });
}

export function parseMoney(value: unknown, field = "amount"): Prisma.Decimal {
  if (typeof value !== "string" && typeof value !== "number") throw new ApiError(400, "INVALID_INPUT");
  try {
    const amount = new Prisma.Decimal(value);
    if (!amount.isFinite() || amount.lte(0) || !amount.equals(amount.toDecimalPlaces(2))) throw new ApiError(400, `INVALID_${field.toUpperCase()}`);
    return amount;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, `INVALID_${field.toUpperCase()}`);
  }
}

export function parseOptionalMoney(value: unknown): Prisma.Decimal | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" && typeof value !== "number") throw new ApiError(400, "INVALID_INPUT");
  try {
    const amount = new Prisma.Decimal(value);
    if (!amount.isFinite() || amount.isNegative() || !amount.equals(amount.toDecimalPlaces(2))) throw new ApiError(400, "INVALID_CREDIT_LIMIT");
    return amount;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "INVALID_CREDIT_LIMIT");
  }
}

export function validateAllocation(total: Prisma.Decimal, paid: Prisma.Decimal, allocation: Prisma.Decimal) {
  if (allocation.lte(0)) throw new ApiError(400, "INVALID_ALLOCATION");
  if (paid.plus(allocation).gt(total)) throw new ApiError(400, "OVERPAYMENT");
}

export function validateCreditLimit(openBalance: Prisma.Decimal, newAmount: Prisma.Decimal, creditLimit: Prisma.Decimal | null) {
  return creditLimit === null || openBalance.plus(newAmount).lte(creditLimit);
}

export function billStatus(paid: Prisma.Decimal, total: Prisma.Decimal): "UNPAID" | "PARTIAL" | "PAID" {
  if (paid.gte(total)) return "PAID";
  if (paid.gt(0)) return "PARTIAL";
  return "UNPAID";
}
