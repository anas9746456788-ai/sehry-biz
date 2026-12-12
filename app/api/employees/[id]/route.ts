import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { getAuthorizedShopIds, parseId, requireAuth } from "@/lib/auth";
import { assertEmployeeShop, employeeError, employeeSelect, parseEmployeeInput } from "@/lib/employees";
import { prisma } from "@/lib/prisma";
import { jsonResponse, serializeForJson } from "@/lib/serialize";

type Context = { params: Promise<{ id: string }> };
async function target(context: Context) {
  const id = parseId((await context.params).id);
  if (!id) throw new ApiError(400, "INVALID_ID");
  return id;
}

export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    const user = await requireAuth();
    const employee = await prisma.employee.findUnique({ where: { id: await target(context) }, select: employeeSelect });
    if (!employee) throw new ApiError(404, "NOT_FOUND");
    if (user.role === "SHOP_MANAGER" && !(await getAuthorizedShopIds(BigInt(user.id))).includes(employee.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    return jsonResponse(employee, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeError(error); }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireAuth(), id = await target(context);
    const patch = await readJson(request);
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new ApiError(400, "INVALID_INPUT");
    const ids = user.role === "SHOP_MANAGER" ? await getAuthorizedShopIds(BigInt(user.id)) : null;
    const employee = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.employee.findUnique({ where: { id }, select: employeeSelect });
      if (!existing) throw new ApiError(404, "NOT_FOUND");
      if (ids && (!ids.includes(existing.shopId) || existing.approvalStatus === "APPROVED")) throw new ApiError(403, "ACCESS_DENIED");
      const old = serializeForJson(existing);
      const input = parseEmployeeInput({ ...old,
        saudiIdExp: old.saudiIdExp?.slice(0, 10), baladiyaExp: old.baladiyaExp?.slice(0, 10), passportExp: old.passportExp?.slice(0, 10),
        ...patch });
      if (ids && !ids.includes(input.shopId)) throw new ApiError(403, "ACCESS_DENIED");
      await assertEmployeeShop(tx, input.shopId, BigInt(user.id), Boolean(ids));
      if (ids) await assertEmployeeShop(tx, existing.shopId, BigInt(user.id), true);
      return tx.employee.update({ where: { id }, data: input, select: employeeSelect });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return jsonResponse(employee);
  } catch (error) { return employeeError(error); }
}
