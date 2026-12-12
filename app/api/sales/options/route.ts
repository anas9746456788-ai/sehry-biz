import { connection } from "next/server";
import { ApiError } from "@/lib/api";
import { getAuthorizedShopIds, requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { salesDate, salesError, salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireAuth(), params = new URL(request.url).searchParams;
    const manager = user.role === "SHOP_MANAGER";
    const ids = manager ? await getAuthorizedShopIds(BigInt(user.id)) : null;
    const shopValue = params.get("shopId"), dateValue = params.get("saleDate");
    const shopId = shopValue ? salesId(shopValue) : null;
    if (manager && shopId && !ids?.includes(shopId)) throw new ApiError(403, "ACCESS_DENIED");
    const shops = await prisma.shop.findMany({
      where: { ...(manager ? { userAssignments: { some: { userId: BigInt(user.id) } } } : {}) },
      select: { id: true, shopCode: true, nameEn: true, nameAr: true, status: true, companyId: true, settlementType: true,
        company: { select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } } },
      orderBy: { shopCode: "asc" },
    });
    let rates: { cardType: string; defaultRatePct: string; vatPct: string }[] = [];
    if (shopId && dateValue) {
      const shop = shops.find((entry) => entry.id === shopId);
      if (!shop) throw new ApiError(manager ? 403 : 404, manager ? "ACCESS_DENIED" : "NOT_FOUND");
      const all = await prisma.cardMdrRate.findMany({ where: { companyId: shop.companyId, effectiveFrom: { lte: salesDate(dateValue) } },
        orderBy: [{ effectiveFrom: "desc" }, { id: "desc" }] });
      const seen = new Set<string>();
      rates = all.filter((rate) => {
        if (seen.has(rate.cardType)) return false;
        seen.add(rate.cardType);
        return true;
      }).map((rate) => ({ cardType: rate.cardType, defaultRatePct: rate.defaultRatePct.toFixed(3), vatPct: rate.vatPct.toFixed(2) }));
    }
    return jsonResponse({ shops, rates }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return salesError(error); }
}
