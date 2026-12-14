import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, assertShopAccess, getAuthorizedShopIds, requireFinanceAccess, requireAdmin } from "@/lib/auth";
import { postBill } from "@/lib/accounting";
import { assertBillSupplier, auditBill, billData, billError, billSelect, managerBill, parseBill } from "@/lib/bills";
import { prisma } from "@/lib/prisma";
import { assertSalesShop, salesId } from "@/lib/sales";
import { jsonResponse, serializeForJson } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";

type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    const user = await requireFinanceAccess(), id = salesId((await context.params).id), manager = user.role === "SHOP_MANAGER";
    const bill = await prisma.purchaseBill.findFirst({ where: { id, ...(manager ? { shop: { userAssignments: { some: { userId: BigInt(user.id) } } } } : {}) }, select: billSelect });
    if (!bill) throw new ApiError(404, "NOT_FOUND");
    assertCompanyAccess(user, bill.companyId);
    return jsonResponse(manager ? managerBill(bill) : bill, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return billError(error); }
}
export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess(), id = salesId((await context.params).id), body = await readJson(request), manager = user.role === "SHOP_MANAGER";
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
    const locking = (body as Record<string, unknown>).action === "LOCK";
    if (locking && manager) throw new ApiError(403, "ACCESS_DENIED");
    const input = locking ? null : parseBill(body);
    if (manager && input && !(await getAuthorizedShopIds(BigInt(user.id))).includes(input.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    if (input) await assertShopAccess(user, input.shopId);
    const bill = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_bills WHERE id = ${id} FOR UPDATE`;
      const old = await tx.purchaseBill.findUnique({ where: { id }, select: billSelect });
      if (!old) throw new ApiError(404, "NOT_FOUND");
      await assertPeriodOpen(tx, old.companyId, old.billDate);
      assertCompanyAccess(user, old.companyId);
      await assertPeriodOpen(tx, old.companyId, input?.billDate ?? old.billDate);
      await assertSalesShop(tx, old.shopId, BigInt(user.id), manager);
      if (old.isLocked) throw new ApiError(409, "BILL_LOCKED");
      if (await tx.supplierPayment.count({ where: { purchaseBillId: id } })) throw new ApiError(409, "BILL_HAS_PAYMENTS");
      let data;
      if (input) {
        const shop = await assertSalesShop(tx, input.shopId, BigInt(user.id), manager);
        if (shop.status !== "ACTIVE") throw new ApiError(400, "INACTIVE_SHOP");
        await assertBillSupplier(tx, input);
        data = { ...billData(input), companyId: shop.companyId };
      } else data = { isLocked: true };
      const result = await tx.purchaseBill.update({ where: { id }, data, select: billSelect });
      await auditBill(tx, BigInt(user.id), locking ? "BILL_LOCKED" : "BILL_UPDATED", result, old);
      if (locking) await postBill(tx, result.id, BigInt(user.id));
      return result;
    });
    return jsonResponse(manager ? managerBill(bill) : bill);
  } catch (error) { return billError(error); }
}
export async function DELETE(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const id = salesId((await context.params).id);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_bills WHERE id = ${id} FOR UPDATE`;
      const old = await tx.purchaseBill.findUnique({ where: { id }, select: billSelect });
      if (!old) throw new ApiError(404, "NOT_FOUND");
      if (old.isLocked || await tx.supplierPayment.count({ where: { purchaseBillId: id } })) throw new ApiError(409, "BILL_LOCKED");
      await tx.purchaseBill.delete({ where: { id } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "purchase_bills", recordId: id, action: "BILL_DELETED", oldValuesJson: serializeForJson(old) as Prisma.InputJsonObject } });
    });
    return new Response(null, { status: 204 });
  } catch (error) { return billError(error); }
}
