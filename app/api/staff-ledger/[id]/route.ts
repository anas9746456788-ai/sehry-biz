import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { saudiToday } from "@/lib/expiry";
import { prisma } from "@/lib/prisma";
import { salesDate, salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { bodyObject, calcDeduction, money } from "@/lib/staff-ledger";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin(), id = salesId((await params).id), raw = bodyObject(await readJson(request));
    if (raw.action !== "SCHEDULE" && raw.action !== "DEDUCT") throw new ApiError(400, "INVALID_INPUT");
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM salary_advances WHERE id = ${id} FOR UPDATE`;
      const advance = await tx.salaryAdvance.findUnique({ where: { id } });
      if (!advance) throw new ApiError(404, "NOT_FOUND");
      if (advance.status !== "OPEN" || advance.remainingBalance.lte(0)) throw new ApiError(409, "ADVANCE_CLOSED");
      if (raw.action === "SCHEDULE") {
        const amount = money(raw.amount);
        if (amount.gt(advance.totalAmount)) throw new ApiError(400, "INVALID_AMOUNT");
        const row = await tx.salaryAdvance.update({ where: { id }, data: { monthlyDeduction: amount } });
        await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "salary_advances", recordId: id, action: "SCHEDULE",
          oldValuesJson: { monthlyDeduction: advance.monthlyDeduction.toFixed(2) }, newValuesJson: { monthlyDeduction: amount.toFixed(2) } } });
        return row;
      }
      if (typeof raw.date !== "string") throw new ApiError(400, "INVALID_DATE");
      const date = salesDate(raw.date);
      if (date < advance.advanceDate || date > saudiToday()) throw new ApiError(400, "INVALID_DATE");
      const amount = money(raw.amount, true), balance = calcDeduction(advance.remainingBalance, amount);
      const prior = await tx.auditLog.findMany({ where: { tableName: "salary_advances", recordId: id, action: "DEDUCT" }, select: { newValuesJson: true } });
      let computed = advance.totalAmount;
      for (const item of prior) {
        const value = item.newValuesJson;
        if (!value || Array.isArray(value) || typeof value !== "object" || typeof value.date !== "string" || typeof value.amount !== "string") throw new ApiError(409, "INVALID_LEDGER");
        if (value.date.slice(0, 7) === raw.date.slice(0, 7)) throw new ApiError(409, "DUPLICATE_DEDUCTION");
        if (value.date > raw.date) throw new ApiError(409, "INVALID_ORDER");
        computed = computed.minus(money(value.amount, true));
      }
      if (!computed.equals(advance.remainingBalance)) throw new ApiError(409, "UNRECONCILED_LEDGER");
      const row = await tx.salaryAdvance.update({ where: { id }, data: { remainingBalance: balance, status: balance.isZero() ? "CLOSED" : "OPEN" } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "salary_advances", recordId: id, action: "DEDUCT",
        oldValuesJson: { remainingBalance: advance.remainingBalance.toFixed(2) },
        newValuesJson: { date: raw.date, amount: amount.toFixed(2), remainingBalance: balance.toFixed(2) } } });
      return row;
    });
    return jsonResponse(result);
  } catch (error) { return apiError(error); }
}
