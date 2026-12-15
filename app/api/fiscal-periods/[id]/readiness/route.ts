import { ApiError, apiError } from "@/lib/api";
import { assertCompanyAccess, parseId, requireFinanceAccess } from "@/lib/auth";
import { periodReadiness } from "@/lib/fiscal-period";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireFinanceAccess();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404, "NOT_FOUND");
    const period = await prisma.fiscalPeriod.findUnique({ where: { id } });
    if (!period) throw new ApiError(404, "NOT_FOUND");
    assertCompanyAccess(user, period.companyId);
    return jsonResponse(await periodReadiness(prisma, period));
  } catch (error) { return apiError(error); }
}
