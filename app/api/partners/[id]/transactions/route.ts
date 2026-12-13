import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertShopAccess, requireFinanceAccess } from "@/lib/auth";
import { parsePartnerTransaction, partnerAudit } from "@/lib/partners";
import { prisma } from "@/lib/prisma";
import { salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess(), partnerId = salesId((await params).id), input = parsePartnerTransaction(await readJson(request));
    await assertShopAccess(user, input.shopId);
    const created = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM partners WHERE id = ${partnerId} FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM shops WHERE id = ${input.shopId} FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM partner_shop_links WHERE partner_id = ${partnerId} AND shop_id = ${input.shopId} FOR SHARE`;
      const [partner, shop, link] = await Promise.all([
        tx.partner.findUnique({ where: { id: partnerId } }), tx.shop.findUnique({ where: { id: input.shopId } }),
        tx.partnerShopLink.findUnique({ where: { partnerId_shopId: { partnerId, shopId: input.shopId } } }),
      ]);
      const expected = input.txnType === "FIXED_PAYOUT" ? "PARTNER_FIXED_PAYOUT" : "VARIABLE_ASSET_RECEIPT";
      if (!partner || !shop || !link || partner.status !== "ACTIVE" || shop.status !== "ACTIVE" ||
          !link.isActive || link.settlementType !== input.txnType || shop.settlementType !== expected) throw new ApiError(400, "INVALID_LINK");
      const row = await tx.partnerTransaction.create({ data: { ...input, partnerId, companyId: shop.companyId, createdBy: BigInt(user.id) } });
      await partnerAudit(tx, BigInt(user.id), "partner_transactions", row.id, "CREATE", row);
      return row;
    });
    return jsonResponse(created, { status: 201 });
  } catch (error) { return apiError(error); }
}
