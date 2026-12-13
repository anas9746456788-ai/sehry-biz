import { connection } from "next/server";
import { ApiError } from "@/lib/api";
import { getAuthorizedShopIds, rejectAccountant, requireAuth } from "@/lib/auth";
import { assertEmployeeShop, employeeError } from "@/lib/employees";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { transferId } from "@/lib/transfers";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const user = await requireAuth(), id = transferId((await context.params).id);
    rejectAccountant(user);
    const ids = user.role === "SHOP_MANAGER" ? await getAuthorizedShopIds(BigInt(user.id)) : null;
    const shops = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id} FOR SHARE`;
      const employee = await tx.employee.findUnique({ where: { id }, select: { shopId: true, shop: { select: { companyId: true } } } });
      if (!employee) throw new ApiError(404, "NOT_FOUND");
      if (ids && !ids.includes(employee.shopId)) throw new ApiError(403, "ACCESS_DENIED");
      if (ids) await assertEmployeeShop(tx, employee.shopId, BigInt(user.id), true);
      return tx.shop.findMany({ where: { status: "ACTIVE", id: { not: employee.shopId },
        ...(ids ? { companyId: employee.shop.companyId } : {}) },
        select: { id: true, shopCode: true, nameEn: true, nameAr: true }, orderBy: { shopCode: "asc" } });
    });
    return jsonResponse(shops, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeError(error); }
}
