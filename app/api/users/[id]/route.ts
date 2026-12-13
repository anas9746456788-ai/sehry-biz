import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { apiError, ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { hashPassword, parseId, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertAdminStillActive, assertCompanyExists, assertShopsExist, parseUserInput, userSelect } from "@/lib/users";

type Context = { params: Promise<{ id: string }> };

async function userId(context: Context): Promise<bigint> {
  const id = parseId((await context.params).id);
  if (!id) throw new ApiError(400, "INVALID_ID");
  return id;
}

export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    await requireAdmin();
    const user = await prisma.user.findUnique({ where: { id: await userId(context) }, select: userSelect });
    if (!user) throw new ApiError(404, "NOT_FOUND");
    return jsonResponse(user, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const actor = await requireAdmin();
    const id = await userId(context);
    const input = parseUserInput(await readJson(request), false);
    if (actor.id === id.toString() && (!input.isActive || input.role !== "FULL_ACCESS_ADMIN")) {
      throw new ApiError(400, "CANNOT_DISABLE_SELF");
    }
    const passwordHash = input.password ? await hashPassword(input.password) : undefined;
    const user = await prisma.$transaction(async (tx) => {
      await assertAdminStillActive(tx, BigInt(actor.id));
      await assertShopsExist(tx, input.shopIds);
      await assertCompanyExists(tx, input.allowedCompanyId);
      const role = await tx.role.findUnique({ where: { roleCode: input.role }, select: { id: true } });
      if (!role) throw new ApiError(400, "INVALID_ROLE");
      await tx.userShopAssignment.deleteMany({ where: { userId: id } });
      const before = await tx.user.findUnique({ where: { id }, select: { allowedCompanyId: true, role: { select: { roleCode: true } } } });
      if (!before) throw new ApiError(404, "NOT_FOUND");
      const updated = await tx.user.update({
        where: { id },
        data: {
          username: input.username, fullName: input.fullName, passwordHash, allowedCompanyId: input.allowedCompanyId,
          preferredLang: input.preferredLang, isActive: input.isActive, roleId: role.id,
          shopAssignments: { create: input.shopIds.map((shopId) => ({ shopId })) },
        },
        select: userSelect,
      });
      if (before.role.roleCode !== input.role || before.allowedCompanyId !== input.allowedCompanyId) {
        await tx.auditLog.create({ data: { userId: BigInt(actor.id), tableName: "users", recordId: id, action: "USER_ROLE_SCOPE",
          oldValuesJson: { role: before.role.roleCode, allowedCompanyId: before.allowedCompanyId?.toString() ?? null },
          newValuesJson: { role: input.role, allowedCompanyId: input.allowedCompanyId?.toString() ?? null } } });
      }
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return jsonResponse(user);
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const actor = await requireAdmin();
    const id = await userId(context);
    if (actor.id === id.toString()) throw new ApiError(400, "CANNOT_DISABLE_SELF");
    const user = await prisma.$transaction(async (tx) => {
      await assertAdminStillActive(tx, BigInt(actor.id));
      return tx.user.update({ where: { id }, data: { isActive: false }, select: userSelect });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return jsonResponse(user);
  } catch (error) {
    return apiError(error);
  }
}
