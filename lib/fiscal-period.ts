import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";

export async function assertPeriodOpen(
  tx: Prisma.TransactionClient,
  companyId: bigint,
  transactionDate: Date,
) {
  const date = new Date(Date.UTC(
    transactionDate.getUTCFullYear(),
    transactionDate.getUTCMonth(),
    transactionDate.getUTCDate(),
  ));
  const locked = await tx.fiscalPeriod.findFirst({
    where: {
      companyId,
      status: "LOCKED",
      startDate: { lte: date },
      endDate: { gte: date },
    },
    select: { id: true, name: true },
  });
  if (locked) throw new ApiError(409, "PERIOD_LOCKED");
  return true;
}

export function validateFiscalDates(name: string, startDate: Date, endDate: Date) {
  if (!/^\d{4}-\d{2}$/.test(name)) throw new ApiError(400, "INVALID_PERIOD");
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime()) || startDate > endDate) {
    throw new ApiError(400, "INVALID_DATE");
  }
  const [year, month] = name.split("-").map(Number);
  const expectedStart = new Date(Date.UTC(year, month - 1, 1));
  const expectedEnd = new Date(Date.UTC(year, month, 0));
  if (startDate.getTime() !== expectedStart.getTime() || endDate.getTime() !== expectedEnd.getTime()) {
    throw new ApiError(400, "INVALID_PERIOD");
  }
}
