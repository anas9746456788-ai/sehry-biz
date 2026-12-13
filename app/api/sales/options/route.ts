import { connection } from "next/server";
import { ApiError } from "@/lib/api";
import { companyScopeWhere, getAuthorizedShopIds, requireAuth, scopedCompanyId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { activeSalesChannels, branchCashExpenseTotal, latestSalesRates, salesDate, salesError, salesId } from "@/lib/sales";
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
      where: { ...(manager ? { userAssignments: { some: { userId: BigInt(user.id) } } } : companyScopeWhere(user)) },
      select: { id: true, shopCode: true, nameEn: true, nameAr: true, status: true, companyId: true, settlementType: true,
        company: { select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } } },
      orderBy: { shopCode: "asc" },
    });
    const scoped = scopedCompanyId(user);
    const companies = manager ? [] : await prisma.company.findMany({
      where: scoped === null ? {} : { id: scoped },
      select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true },
      orderBy: { companySlot: "asc" },
    });
    let cardTypes: string[] = [];
    let channels: Awaited<ReturnType<typeof activeSalesChannels>> = [];
    let rates: Awaited<ReturnType<typeof latestSalesRates>> = [];
    let branchCashExpenses = "0.00";
    if (shopId && dateValue) {
      const shop = shops.find((entry) => entry.id === shopId);
      if (!shop) throw new ApiError(manager || scoped !== null ? 403 : 404, manager || scoped !== null ? "ACCESS_DENIED" : "NOT_FOUND");
      rates = await latestSalesRates(prisma, shop.companyId, salesDate(dateValue));
      cardTypes = rates.map((rate) => rate.type);
      channels = await activeSalesChannels(prisma, shop.companyId);
      branchCashExpenses = (await branchCashExpenseTotal(prisma, shop.id, salesDate(dateValue))).toFixed(2);
    }
    return jsonResponse({ shops, cardTypes, companies, channels, branchCashExpenses, ...(!manager ? { rates } : {}) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return salesError(error); }
}
