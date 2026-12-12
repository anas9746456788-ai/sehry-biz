import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { getAuthorizedShopIds, requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertSalesShop, auditSale, parseSale, saleData, salesDate, salesError, salesId, salesSelect } from "@/lib/sales";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireAuth(), q = new URL(request.url).searchParams;
    const scope = q.get("scope") || "all", shop = q.get("shopId") || "", status = q.get("status") || "";
    const settlement = q.get("settlementType") || "", search = (q.get("search") || "").trim();
    const from = q.get("from") || "", to = q.get("to") || "";
    if (!["all", "slot1", "slot2"].includes(scope) || !["", "LOCKED", "OPEN"].includes(status) ||
      !["", "OWN_STORE", "PARTNER_FIXED_PAYOUT", "VARIABLE_ASSET_RECEIPT"].includes(settlement) || search.length > 200) throw new ApiError(400, "INVALID_FILTER");
    const shopId = shop ? salesId(shop) : null, begin = from ? salesDate(from) : undefined, end = to ? salesDate(to) : undefined;
    if (begin && end && begin > end) throw new ApiError(400, "INVALID_DATE");
    const ids = user.role === "SHOP_MANAGER" ? await getAuthorizedShopIds(BigInt(user.id)) : null;
    if (ids && shopId && !ids.includes(shopId)) throw new ApiError(403, "ACCESS_DENIED");
    const where: Prisma.DailyPosSaleWhereInput = {
      ...(ids ? { shopId: { in: ids }, shop: { userAssignments: { some: { userId: BigInt(user.id) } } } } : {}),
      ...(shopId ? { AND: { shopId } } : {}),
      ...(scope === "all" ? {} : { company: { companySlot: scope === "slot1" ? 1 : 2 } }),
      ...(status ? { isLocked: status === "LOCKED" } : {}),
      ...(settlement ? { shop: { settlementType: settlement, ...(ids ? { userAssignments: { some: { userId: BigInt(user.id) } } } : {}) } } : {}),
      ...(begin || end ? { saleDate: { ...(begin ? { gte: begin } : {}), ...(end ? { lte: end } : {}) } } : {}),
      ...(search ? { shop: { ...(settlement ? { settlementType: settlement } : {}), ...(ids ? { userAssignments: { some: { userId: BigInt(user.id) } } } : {}),
        OR: [{ shopCode: { contains: search, mode: "insensitive" } }, { nameEn: { contains: search, mode: "insensitive" } }, { nameAr: { contains: search, mode: "insensitive" } }] } } : {}),
    };
    const rows = await prisma.dailyPosSale.findMany({ where, select: salesSelect, orderBy: [{ saleDate: "desc" }, { id: "desc" }] });
    return jsonResponse(rows, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return salesError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAuth(), input = parseSale(await readJson(request)), manager = user.role === "SHOP_MANAGER";
    if (manager && !(await getAuthorizedShopIds(BigInt(user.id))).includes(input.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    const sale = await prisma.$transaction(async (tx) => {
      const shop = await assertSalesShop(tx, input.shopId, BigInt(user.id), manager);
      if (shop.status !== "ACTIVE") throw new ApiError(400, "INACTIVE_SHOP");
      const record = await tx.dailyPosSale.create({ data: { ...saleData(input), companyId: shop.companyId, postedBy: BigInt(user.id) }, select: salesSelect });
      await auditSale(tx, BigInt(user.id), "SALE_CREATED", record);
      return record;
    });
    return jsonResponse(sale, { status: 201 });
  } catch (error) { return salesError(error); }
}
