import { apiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { parseReview, reviewDeposit } from "@/lib/cash-control";
import { prisma } from "@/lib/prisma";
import { salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    const user = await requireAdmin();
    assertSameOrigin(request);
    const id = salesId((await context.params).id);
    const review = parseReview(await readJson(request));
    const row = await prisma.$transaction((tx) => reviewDeposit(tx, id, review, BigInt(user.id)), { timeout: 20000 });
    return jsonResponse(row);
  } catch (error) { return apiError(error); }
}
