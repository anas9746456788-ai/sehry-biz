import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertShopAccess, companyScopeWhere, enforceSlotScope, getAuthorizedShopIds, requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";
import { assertSalesShop, auditCashVariance, auditSale, calculateSale, cashCountData, managerSale, parseSale, replaceChannelBreakdowns, saleData, salesDate, salesError, salesId, salesSelect } from "@/lib/sales";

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
    await assertShopAccess(user, shopId);
    const companyScope = enforceSlotScope(user, scope);
    const where: Prisma.DailyPosSaleWhereInput = {
      ...companyScopeWhere(user),
      ...(ids ? { shopId: { in: ids }, shop: { userAssignments: { some: { userId: BigInt(user.id) } } } } : {}),
      ...(shopId ? { AND: { shopId } } : {}),
      ...(companyScope === "all" ? {} : { company: { companySlot: companyScope === "slot1" ? 1 : 2 } }),
      ...(status ? { isLocked: status === "LOCKED" } : {}),
      ...(settlement ? { shop: { settlementType: settlement, ...(ids ? { userAssignments: { some: { userId: BigInt(user.id) } } } : {}) } } : {}),
      ...(begin || end ? { saleDate: { ...(begin ? { gte: begin } : {}), ...(end ? { lte: end } : {}) } } : {}),
      ...(search ? { shop: { ...(settlement ? { settlementType: settlement } : {}), ...(ids ? { userAssignments: { some: { userId: BigInt(user.id) } } } : {}),
        OR: [{ shopCode: { contains: search, mode: "insensitive" } }, { nameEn: { contains: search, mode: "insensitive" } }, { nameAr: { contains: search, mode: "insensitive" } }] } } : {}),
    };
    const rows = await prisma.dailyPosSale.findMany({ where, select: salesSelect, orderBy: [{ saleDate: "desc" }, { id: "desc" }], ...(ids ? { take: 5 } : {}) });
    const summary = ids ? null : rows.reduce((total, row) => ({
      gross: total.gross.plus(row.totalGross), cash: total.cash.plus(row.cashAmt),
      card: total.card.plus(row.totalGross).minus(row.cashAmt).minus(row.channelGross), mdr: total.mdr.plus(row.totalMdrFee).plus(row.mdrInputVat),
      settlement: total.settlement.plus(row.netSettlement),
      channels: total.channels.plus(row.channelGross), commission: total.commission.plus(row.channelCommission),
      vat: total.vat.plus(row.outputVat),
      receivable: total.receivable.plus(row.cashAmt).plus(row.netSettlement).plus(row.channelGross).minus(row.channelCommission),
    }), { gross: new Prisma.Decimal(0), cash: new Prisma.Decimal(0), card: new Prisma.Decimal(0), mdr: new Prisma.Decimal(0), settlement: new Prisma.Decimal(0),
      channels: new Prisma.Decimal(0), commission: new Prisma.Decimal(0), vat: new Prisma.Decimal(0), receivable: new Prisma.Decimal(0) });
    return jsonResponse({ rows: ids ? rows.map(managerSale) : rows, summary }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return salesError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAuth(), input = parseSale(await readJson(request)), manager = user.role === "SHOP_MANAGER";
    if (manager && !(await getAuthorizedShopIds(BigInt(user.id))).includes(input.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    await assertShopAccess(user, input.shopId);
    const sale = await prisma.$transaction(async (tx) => {
      const shop = await assertSalesShop(tx, input.shopId, BigInt(user.id), manager);
      await assertPeriodOpen(tx, shop.companyId, input.saleDate);
      if (shop.status !== "ACTIVE") throw new ApiError(400, "INACTIVE_SHOP");
      const calculated = await calculateSale(tx, shop.companyId, input);
      const cashCount = await cashCountData(tx, input);
      const draft = await tx.dailyPosSale.create({ data: { ...saleData(calculated), ...cashCount, companyId: shop.companyId, postedBy: BigInt(user.id) }, select: { id: true } });
      await replaceChannelBreakdowns(tx, draft.id, calculated);
      const record = await tx.dailyPosSale.findUniqueOrThrow({ where: { id: draft.id }, select: salesSelect });
      await auditSale(tx, BigInt(user.id), "SALE_CREATED", record);
      await auditCashVariance(tx, BigInt(user.id), record);
      return record;
    });
    return jsonResponse(manager ? managerSale(sale) : sale, { status: 201 });
  } catch (error) { return salesError(error); }
}
