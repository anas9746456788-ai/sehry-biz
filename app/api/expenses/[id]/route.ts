import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { postExpense } from "@/lib/accounting";
import { apiError, ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, assertShopAccess, getAuthorizedShopIds, requireAdmin, requireAuth } from "@/lib/auth";
import { auditExpense, expenseData, expenseSelect, managerExpense, parseExpense } from "@/lib/expenses";
import { prisma } from "@/lib/prisma";
import { assertSalesShop, salesId } from "@/lib/sales";
import { jsonResponse, serializeForJson } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";

type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    const user = await requireAuth(), manager = user.role === "SHOP_MANAGER", id = salesId((await context.params).id);
    const row = await prisma.companyExpense.findFirst({ where: { id, ...(manager ? { shop: { userAssignments: { some: { userId: BigInt(user.id) } } } } : {}) }, select: expenseSelect });
    if (!row) throw new ApiError(404, "NOT_FOUND");
    assertCompanyAccess(user, row.companyId);
    if (manager) return jsonResponse(managerExpense(row), { headers: { "Cache-Control": "no-store" } });
    const [employee, vehicle] = await Promise.all([
      row.empId ? prisma.employee.findUnique({ where: { id: row.empId }, select: { empCode: true, nameEn: true, nameAr: true } }) : null,
      row.vehicleId ? prisma.vehicle.findUnique({ where: { id: row.vehicleId }, select: { vehicleCode: true, numberPlateEn: true, numberPlateAr: true } }) : null,
    ]);
    return jsonResponse({ ...row, employee, vehicle }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireAuth(), manager = user.role === "SHOP_MANAGER", id = salesId((await context.params).id), body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
    const locking = (body as Record<string, unknown>).action === "LOCK";
    if (locking && manager) throw new ApiError(403, "ACCESS_DENIED");
    const input = locking ? null : parseExpense(body);
    if (manager && input && (!input.shopId || !(await getAuthorizedShopIds(BigInt(user.id))).includes(input.shopId))) throw new ApiError(403, "ACCESS_DENIED");
    if (input) { assertCompanyAccess(user, input.companyId); await assertShopAccess(user, input.shopId); }
    const row = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM company_expenses WHERE id = ${id} FOR UPDATE`;
      const old = await tx.companyExpense.findUnique({ where: { id }, select: expenseSelect });
      if (!old) throw new ApiError(404, "NOT_FOUND");
      await assertPeriodOpen(tx, old.companyId, old.expenseDate);
      assertCompanyAccess(user, old.companyId);
      await assertPeriodOpen(tx, old.companyId, input?.expenseDate ?? old.expenseDate);
      if (manager) { if (!old.shopId) throw new ApiError(403, "ACCESS_DENIED"); await assertSalesShop(tx, old.shopId, BigInt(user.id), true); }
      if (old.isLocked) throw new ApiError(409, "EXPENSE_LOCKED");
      const data = input ? await expenseData(tx, input, BigInt(user.id), manager, old) : { isLocked: true };
      const result = await tx.companyExpense.update({ where: { id }, data, select: expenseSelect });
      await auditExpense(tx, BigInt(user.id), locking ? "EXPENSE_LOCKED" : "EXPENSE_UPDATED", result, old);
      if (locking) await postExpense(tx, result.id, BigInt(user.id));
      return result;
    });
    return jsonResponse(manager ? managerExpense(row) : row);
  } catch (error) { return apiError(error); }
}
export async function DELETE(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const id = salesId((await context.params).id);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM company_expenses WHERE id = ${id} FOR UPDATE`;
      const old = await tx.companyExpense.findUnique({ where: { id }, select: expenseSelect });
      if (!old) throw new ApiError(404, "NOT_FOUND");
      if (old.isLocked) throw new ApiError(409, "EXPENSE_LOCKED");
      await tx.companyExpense.delete({ where: { id } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "company_expenses", recordId: id, action: "EXPENSE_DELETED", oldValuesJson: serializeForJson(old) as Prisma.InputJsonObject } });
    });
    return new Response(null, { status: 204 });
  } catch (error) { return apiError(error); }
}
