import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { getAuthorizedShopIds, rejectAccountant, requireAuth, restrictedShopIds } from "@/lib/auth";
import { assertEmployeeShop, employeeError, employmentStatuses, hasPositiveBasicSalary } from "@/lib/employees";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { listTransfers, parseDate, transferId } from "@/lib/transfers";

type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    const user = await requireAuth(), employeeId = transferId((await context.params).id);
    const ids = await restrictedShopIds(user);
    const rows = await listTransfers(ids, { employeeId });
    if (ids && !rows.length) {
      const current = await prisma.employee.findUnique({ where: { id: employeeId }, select: { shopId: true } });
      if (!current) throw new ApiError(404, "NOT_FOUND");
      if (!ids.includes(current.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    }
    return jsonResponse(rows, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeError(error); }
}

export async function POST(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireAuth(), id = transferId((await context.params).id);
    rejectAccountant(user);
    const ids = user.role === "SHOP_MANAGER" ? await getAuthorizedShopIds(BigInt(user.id)) : null;
    if (ids) {
      const current = await prisma.employee.findUnique({ where: { id }, select: { shopId: true } });
      if (!current) throw new ApiError(404, "NOT_FOUND");
      if (!ids.includes(current.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    }
    const raw = await readJson(request);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ApiError(400, "INVALID_INPUT");
    const data = raw as Record<string, unknown>;
    const toShopId = data.toShopId === undefined || data.toShopId === "" || data.toShopId === null ? null
      : typeof data.toShopId === "string" ? transferId(data.toShopId) : (() => { throw new ApiError(400, "INVALID_INPUT"); })();
    const newStatus = data.newStatus === undefined || data.newStatus === "" || data.newStatus === null ? null : data.newStatus;
    if (newStatus !== null && (typeof newStatus !== "string" || !employmentStatuses.some((s) => s === newStatus))) throw new ApiError(400, "INVALID_INPUT");
    if (data.remarks !== undefined && data.remarks !== null && (typeof data.remarks !== "string" || data.remarks.length > 5000)) throw new ApiError(400, "INVALID_INPUT");
    const effectiveDate = parseDate(data.effectiveDate, true)!;
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id} FOR UPDATE`;
      const current = await tx.employee.findUnique({ where: { id }, select: { id: true, shopId: true, approvalStatus: true, employmentStatus: true, basicSalary: true, shop: { select: { companyId: true } } } });
      if (!current) throw new ApiError(404, "NOT_FOUND");
      if (ids && !ids.includes(current.shopId)) throw new ApiError(403, "ACCESS_DENIED");
      if (ids) await assertEmployeeShop(tx, current.shopId, BigInt(user.id), true);
      if (toShopId) {
        await tx.$queryRaw`SELECT id FROM shops WHERE id = ${toShopId} FOR SHARE`;
        const destination = await tx.shop.findUnique({ where: { id: toShopId }, select: { status: true, companyId: true } });
        if (!destination || destination.status !== "ACTIVE") throw new ApiError(400, "INVALID_DESTINATION");
        if (ids && destination.companyId !== current.shop.companyId) throw new ApiError(403, "ACCESS_DENIED");
      }
      const nextShop = toShopId ?? current.shopId, nextStatus = typeof newStatus === "string" ? newStatus : current.employmentStatus;
      if (nextStatus === "ACTIVE" && current.approvalStatus !== "APPROVED") {
        if (ids) throw new ApiError(403, "ACCESS_DENIED");
        if (!hasPositiveBasicSalary(current.basicSalary)) throw new ApiError(400, "SALARY_REQUIRED");
        throw new ApiError(409, "INVALID_APPROVAL_STATE");
      }
      if (nextShop === current.shopId && nextStatus === current.employmentStatus) throw new ApiError(400, "NO_CHANGE");
      await tx.employee.update({ where: { id }, data: { shopId: nextShop, employmentStatus: nextStatus }, select: { id: true } });
      const row = await tx.employeeTransfer.create({ data: { empId: id, fromShopId: current.shopId, toShopId: nextShop,
        oldStatus: current.employmentStatus, newStatus: nextStatus, effectiveDate, changedBy: BigInt(user.id),
        remarks: typeof data.remarks === "string" ? data.remarks.trim() || null : null } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "employees", recordId: id, action: "EMPLOYEE_TRANSFER",
        oldValuesJson: { shopId: current.shopId.toString(), employmentStatus: current.employmentStatus },
        newValuesJson: { shopId: nextShop.toString(), employmentStatus: nextStatus, effectiveDate: effectiveDate.toISOString(), transferId: row.id.toString() } } });
      return row;
    });
    return jsonResponse(result, { status: 201 });
  } catch (error) { return employeeError(error); }
}
