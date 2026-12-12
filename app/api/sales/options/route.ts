import { connection } from "next/server";
import { ApiError } from "@/lib/api";
import { getAuthorizedShopIds, requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { latestSalesRates, salesDate, salesError, salesId } from "@/lib/sales";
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
    const companies = manager ? [] : await prisma.company.findMany({
      select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true },
      orderBy: { companySlot: "asc" },
    });
    let cardTypes: string[] = [];
    if (shopId && dateValue) {
      const shop = shops.find((entry) => entry.id === shopId);
      if (!shop) throw new ApiError(manager ? 403 : 404, manager ? "ACCESS_DENIED" : "NOT_FOUND");
      cardTypes = (await latestSalesRates(prisma, shop.companyId, salesDate(dateValue))).map((rate) => rate.type);
    }
    return jsonResponse({ shops, cardTypes, companies }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return salesError(error); }
}
