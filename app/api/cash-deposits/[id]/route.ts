import { apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, requireFinanceAccess } from "@/lib/auth";
import { parseReview, reviewDeposit } from "@/lib/cash-control";
import { prisma } from "@/lib/prisma";
import { salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    const user = await requireFinanceAccess();
    assertSameOrigin(request);
    const id = salesId((await context.params).id);
    const review = parseReview(await readJson(request));
    const row = await prisma.$transaction(async (tx) => {
      const target = await tx.cashDeposit.findUnique({ where: { id }, select: { companyId: true } });
      if (target) {
        assertCompanyAccess(user, target.companyId);
        await assertPeriodOpen(tx, target.companyId, (await tx.cashDeposit.findUniqueOrThrow({ where: { id }, select: { depositDate: true } })).depositDate);
      }
      return reviewDeposit(tx, id, review, BigInt(user.id));
    }, { timeout: 20000 });
    return jsonResponse(row);
  } catch (error) { return apiError(error); }
}
