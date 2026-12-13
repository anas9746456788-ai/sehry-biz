import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, requireFinanceAccess } from "@/lib/auth";
import { recordAdvanceDeduction } from "@/lib/advance-deduction";
import { prisma } from "@/lib/prisma";
import { salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { bodyObject, money } from "@/lib/staff-ledger";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess(), id = salesId((await params).id), raw = bodyObject(await readJson(request));
    if (raw.action !== "SCHEDULE" && raw.action !== "DEDUCT") throw new ApiError(400, "INVALID_INPUT");
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM salary_advances WHERE id = ${id} FOR UPDATE`;
      const advance = await tx.salaryAdvance.findUnique({ where: { id } });
      if (!advance) throw new ApiError(404, "NOT_FOUND");
      assertCompanyAccess(user, advance.companyId);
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
      return recordAdvanceDeduction(tx, advance, raw.date, money(raw.amount, true), BigInt(user.id));
    });
    return jsonResponse(result);
  } catch (error) { return apiError(error); }
}
