import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { apiError, ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { hashPassword, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertAdminStillActive, assertCompanyExists, assertShopsExist, parseUserInput, userSelect } from "@/lib/users";

export async function GET() {
  await connection();
  try {
    await requireAdmin();
    const [users, shops, employees, companies] = await Promise.all([
      prisma.user.findMany({ select: userSelect, orderBy: { username: "asc" } }),
      prisma.shop.findMany({
        select: { id: true, shopCode: true, nameEn: true, nameAr: true, company: { select: { companySlot: true, nameEn: true, nameAr: true } } },
        orderBy: { shopCode: "asc" },
      }),
      prisma.employee.findMany({
        where: { employmentStatus: "ACTIVE" },
        select: { id: true, empCode: true, nameEn: true, nameAr: true, shopId: true,
          shop: { select: { shopCode: true, nameEn: true, nameAr: true } } },
        orderBy: { empCode: "asc" },
      }),
      prisma.company.findMany({ select: { id: true, companySlot: true, nameEn: true, nameAr: true }, orderBy: { companySlot: "asc" } }),
    ]);
    return jsonResponse({ users, shops, employees, companies }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireAdmin();
    const input = parseUserInput(await readJson(request), true);
    if (!input.password) throw new ApiError(400, "INVALID_INPUT");
    const passwordHash = await hashPassword(input.password);
    const user = await prisma.$transaction(async (tx) => {
      await assertAdminStillActive(tx, BigInt(actor.id));
      await assertShopsExist(tx, input.shopIds);
      await assertCompanyExists(tx, input.allowedCompanyId);
      if (input.employeeId) {
        const employee = await tx.employee.findUnique({
          where: { id: input.employeeId }, select: { employmentStatus: true },
        });
        if (!employee || employee.employmentStatus !== "ACTIVE") throw new ApiError(400, "INVALID_EMPLOYEE");
      }
      const role = await tx.role.findUnique({ where: { roleCode: input.role }, select: { id: true } });
      if (!role) throw new ApiError(400, "INVALID_ROLE");
      const created = await tx.user.create({
        data: {
          username: input.username, fullName: input.fullName, passwordHash, empId: input.employeeId,
          allowedCompanyId: input.allowedCompanyId,
          preferredLang: input.preferredLang, isActive: input.isActive, roleId: role.id,
          shopAssignments: { create: input.shopIds.map((shopId) => ({ shopId })) },
        },
        select: userSelect,
      });
      await tx.auditLog.create({ data: { userId: BigInt(actor.id), tableName: "users", recordId: created.id, action: "USER_CREATE",
        newValuesJson: { role: input.role, allowedCompanyId: input.allowedCompanyId?.toString() ?? null } } });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return jsonResponse(user, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
