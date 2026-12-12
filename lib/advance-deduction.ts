import { Prisma, type SalaryAdvance } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { saudiToday } from "@/lib/expiry";
import { salesDate } from "@/lib/sales";
import { calcDeduction, money } from "@/lib/staff-ledger";

export async function recordAdvanceDeduction(
  tx: Prisma.TransactionClient,
  advance: SalaryAdvance,
  dateText: string,
  amount: Prisma.Decimal,
  userId: bigint,
  payrollRunId?: bigint,
) {
  const date = salesDate(dateText);
  if (date < advance.advanceDate || date > saudiToday()) throw new ApiError(400, "INVALID_DATE");
  if (advance.status !== "OPEN" || advance.remainingBalance.lte(0)) throw new ApiError(409, "ADVANCE_CLOSED");
  const balance = calcDeduction(advance.remainingBalance, amount);
  const prior = await tx.auditLog.findMany({ where: { tableName: "salary_advances", recordId: advance.id, action: "DEDUCT" },
    select: { newValuesJson: true } });
  let computed = advance.totalAmount;
  for (const item of prior) {
    const value = item.newValuesJson;
    if (!value || Array.isArray(value) || typeof value !== "object" || typeof value.date !== "string" || typeof value.amount !== "string") {
      throw new ApiError(409, "INVALID_LEDGER");
    }
    if (value.date.slice(0, 7) === dateText.slice(0, 7)) throw new ApiError(409, "DUPLICATE_DEDUCTION");
    if (value.date > dateText) throw new ApiError(409, "INVALID_ORDER");
    computed = computed.minus(money(value.amount, true));
  }
  if (!computed.equals(advance.remainingBalance)) throw new ApiError(409, "UNRECONCILED_LEDGER");
  const row = await tx.salaryAdvance.update({ where: { id: advance.id },
    data: { remainingBalance: balance, status: balance.isZero() ? "CLOSED" : "OPEN" } });
  await tx.auditLog.create({ data: { userId, tableName: "salary_advances", recordId: advance.id, action: "DEDUCT",
    oldValuesJson: { remainingBalance: advance.remainingBalance.toFixed(2) },
    newValuesJson: { date: dateText, amount: amount.toFixed(2), remainingBalance: balance.toFixed(2),
      ...(payrollRunId === undefined ? {} : { payrollRunId: String(payrollRunId) }) } } });
  return row;
}
