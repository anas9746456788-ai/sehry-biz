import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse, serializeForJson } from "@/lib/serialize";
import { assertShopReferences, parseShopInput, shopError, shopSelect } from "@/lib/shops";

type Context = { params: Promise<{ id: string }> };
async function getId(context: Context) {
  const id = parseId((await context.params).id);
  if (!id) throw new ApiError(400, "INVALID_ID");
  return id;
}

export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    await requireAdmin();
    const shop = await prisma.shop.findUnique({ where: { id: await getId(context) }, select: shopSelect });
    if (!shop) throw new ApiError(404, "NOT_FOUND");
    return jsonResponse(shop, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return shopError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    await requireAdmin();
    const id = await getId(context);
    const patch = await readJson(request);
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new ApiError(400, "INVALID_INPUT");
    const shop = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM shops WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.shop.findUnique({ where: { id } });
      if (!existing) throw new ApiError(404, "NOT_FOUND");
      const input = parseShopInput({ ...serializeForJson(existing), ...patch });
      await assertShopReferences(tx, input.companyId, input.categoryId);
      if (input.companyId !== existing.companyId) {
        const [advance, leave] = await Promise.all([
          tx.salaryAdvance.findFirst({ where: { shopId: id }, select: { id: true } }),
          tx.employeeLeave.findFirst({ where: { shopId: id }, select: { id: true } }),
        ]);
        if (advance || leave) throw new ApiError(409, "SHOP_HAS_STAFF_HISTORY");
      }
      return tx.shop.update({ where: { id }, data: input, select: shopSelect });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return jsonResponse(shop);
  } catch (error) {
    return shopError(error);
  }
}
