import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, assertShopAccess, getAuthorizedShopIds, isFinanceRole, requireAdmin, requireAuth } from "@/lib/auth";
import { postSale } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";
import { jsonResponse, serializeForJson } from "@/lib/serialize";
import { assertSalesShop, auditCashVariance, auditSale, calculateSale, cashCountData, managerSale, parseSale, replaceChannelBreakdowns, saleBreakdown, saleData, salesError, salesId, salesSelect } from "@/lib/sales";
import { assertPeriodOpen } from "@/lib/fiscal-period";

type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    const user = await requireAuth(), id = salesId((await context.params).id);
    const sale = await prisma.dailyPosSale.findFirst({ where: { id, ...(user.role === "SHOP_MANAGER" ? {
      shop: { userAssignments: { some: { userId: BigInt(user.id) } } },
    } : {}) }, select: salesSelect });
    if (!sale) throw new ApiError(404, "NOT_FOUND");
    assertCompanyAccess(user, sale.companyId);
    if (user.role === "SHOP_MANAGER" && !(await getAuthorizedShopIds(BigInt(user.id))).includes(sale.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    return jsonResponse(user.role === "SHOP_MANAGER" ? managerSale(sale) : { ...sale, breakdown: saleBreakdown(sale) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return salesError(error); }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireAuth();
    if (!isFinanceRole(user.role)) throw new ApiError(403, "ACCESS_DENIED");
    const id = salesId((await context.params).id), payload = await readJson(request);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new ApiError(400, "INVALID_INPUT");
    const body = payload as Record<string, unknown>;
    const locking = body.action === "LOCK";
    const input = locking ? null : parseSale(body);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM daily_pos_sales WHERE id = ${id} FOR UPDATE`;
      const old = await tx.dailyPosSale.findUnique({ where: { id }, select: salesSelect });
      if (!old) throw new ApiError(404, "NOT_FOUND");
      await assertPeriodOpen(tx, old.companyId, old.saleDate);
      assertCompanyAccess(user, old.companyId);
      await assertPeriodOpen(tx, old.companyId, input?.saleDate ?? old.saleDate);
      if (old.isLocked) throw new ApiError(409, "SALE_LOCKED");
      let data;
      let calculated: Awaited<ReturnType<typeof calculateSale>> | undefined;
      if (input) {
        await assertShopAccess(user, input.shopId);
        const shop = await assertSalesShop(tx, input.shopId, BigInt(user.id), false);
        if (shop.status !== "ACTIVE") throw new ApiError(400, "INACTIVE_SHOP");
        calculated = await calculateSale(tx, shop.companyId, input);
        await tx.dailySaleChannelBreakdown.deleteMany({ where: { dailySaleId: id } });
        data = { ...saleData(calculated), ...(await cashCountData(tx, input, old)), companyId: shop.companyId };
      } else data = { isLocked: true };
      await tx.dailyPosSale.update({ where: { id }, data, select: { id: true } });
      if (calculated) await replaceChannelBreakdowns(tx, id, calculated);
      const sale = await tx.dailyPosSale.findUniqueOrThrow({ where: { id }, select: salesSelect });
      await auditSale(tx, BigInt(user.id), locking ? "SALE_LOCKED" : "SALE_UPDATED", sale, old);
      if (!locking) await auditCashVariance(tx, BigInt(user.id), sale, old);
      if (locking) await postSale(tx, sale.id, BigInt(user.id));
      return sale;
    });
    return jsonResponse(result);
  } catch (error) { return salesError(error); }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const id = salesId((await context.params).id);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM daily_pos_sales WHERE id = ${id} FOR UPDATE`;
      const old = await tx.dailyPosSale.findUnique({ where: { id }, select: salesSelect });
      if (!old) throw new ApiError(404, "NOT_FOUND");
      if (old.isLocked) throw new ApiError(409, "SALE_LOCKED");
      if (await tx.cashDeposit.count({ where: { dailySaleId: id } })) throw new ApiError(409, "SALE_HAS_DEPOSITS");
      await tx.dailyPosSale.delete({ where: { id } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "daily_pos_sales", recordId: id,
        action: "SALE_DELETED", oldValuesJson: serializeForJson(old) as Prisma.InputJsonObject } });
    });
    return new Response(null, { status: 204 });
  } catch (error) { return salesError(error); }
}
