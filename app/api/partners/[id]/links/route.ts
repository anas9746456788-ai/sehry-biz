import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertShopAccess, requireFinanceAccess } from "@/lib/auth";
import { linkSelect, parseLink, partnerAudit } from "@/lib/partners";
import { prisma } from "@/lib/prisma";
import { salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess(), partnerId = salesId((await params).id), input = parseLink(await readJson(request));
    await assertShopAccess(user, input.shopId);
    const link = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM partners WHERE id = ${partnerId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM shops WHERE id = ${input.shopId} FOR SHARE`;
      const [partner, shop, old] = await Promise.all([
        tx.partner.findUnique({ where: { id: partnerId } }), tx.shop.findUnique({ where: { id: input.shopId } }),
        tx.partnerShopLink.findUnique({ where: { partnerId_shopId: { partnerId, shopId: input.shopId } }, select: linkSelect }),
      ]);
      if (!partner || !shop) throw new ApiError(404, "NOT_FOUND");
      const expected = input.settlementType === "FIXED_PAYOUT" ? "PARTNER_FIXED_PAYOUT" : "VARIABLE_ASSET_RECEIPT";
      if (input.isActive && (partner.status !== "ACTIVE" || shop.status !== "ACTIVE" || shop.settlementType !== expected)) throw new ApiError(400, "INVALID_SHOP");
      const saved = await tx.partnerShopLink.upsert({ where: { partnerId_shopId: { partnerId, shopId: input.shopId } },
        create: { partnerId, ...input }, update: input, select: linkSelect });
      await partnerAudit(tx, BigInt(user.id), "partner_shop_links", saved.id, old ? "UPDATE" : "CREATE", saved, old ?? undefined);
      return saved;
    });
    return jsonResponse(link);
  } catch (error) { return apiError(error); }
}
