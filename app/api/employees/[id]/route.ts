import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { getAuthorizedShopIds, isFinanceRole, parseId, rejectAccountant, requireAuth, restrictedShopIds } from "@/lib/auth";
import { adminDossierSelect, assertEmployeeShop, assertManagerEmployeeInput, employeeDossierSelect, employeeError, employeeSelect, hasPositiveBasicSalary, managerEmployeeResult, parseEmployeeInput } from "@/lib/employees";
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
    const id = await target(context);
    const adminEmployee = isFinanceRole(user.role)
      ? await prisma.employee.findUnique({ where: { id }, select: adminDossierSelect })
      : null;
    const employee = adminEmployee ?? await prisma.employee.findUnique({ where: { id }, select: employeeDossierSelect });
    if (!employee) throw new ApiError(404, "NOT_FOUND");
    const allowedShops = await restrictedShopIds(user);
    if (allowedShops && !allowedShops.includes(employee.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    const users = await prisma.user.findMany({ where: { id: { in: [employee.submittedBy, ...(employee.approvedBy ? [employee.approvedBy] : [])] } },
      select: { id: true, fullName: true } });
    const names = { submitterName: users.find((item) => item.id === employee.submittedBy)?.fullName ?? null,
      approverName: users.find((item) => item.id === employee.approvedBy)?.fullName ?? null };
    const grossSalary = adminEmployee
      ? adminEmployee.basicSalary.plus(adminEmployee.housingAllowance).plus(adminEmployee.transportAllowance).plus(adminEmployee.otherAllowances).toFixed(2)
      : undefined;
    const safeEmployee = user.role === "SHOP_MANAGER" ? managerEmployeeResult({ ...employee, ...names })
      : { ...employee, ...names, ...(grossSalary === undefined ? {} : { grossSalary }) };
    return jsonResponse(safeEmployee, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeError(error); }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireAuth(), id = await target(context);
    rejectAccountant(user);
    const patch = await readJson(request);
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new ApiError(400, "INVALID_INPUT");
    if (user.role === "SHOP_MANAGER") assertManagerEmployeeInput(patch);
    const ids = user.role === "SHOP_MANAGER" ? await getAuthorizedShopIds(BigInt(user.id)) : null;
    const employee = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.employee.findUnique({ where: { id }, select: { ...employeeSelect, basicSalary: true } });
      if (!existing) throw new ApiError(404, "NOT_FOUND");
      if (ids && (!ids.includes(existing.shopId) || existing.approvalStatus === "APPROVED")) throw new ApiError(403, "ACCESS_DENIED");
      const changes = patch as Record<string, unknown>;
      if (existing.approvalStatus === "PENDING_ADMIN_APPROVAL" && (changes.approvalStatus === "APPROVED" || changes.employmentStatus === "ACTIVE")) {
        if (!hasPositiveBasicSalary(changes.basicSalary === undefined ? existing.basicSalary : changes.basicSalary)) throw new ApiError(400, "SALARY_REQUIRED");
        throw new ApiError(409, "INVALID_APPROVAL_STATE");
      }
      const old = serializeForJson(existing);
      const input = parseEmployeeInput({ ...old,
        saudiIdExp: old.saudiIdExp?.slice(0, 10), baladiyaExp: old.baladiyaExp?.slice(0, 10), passportExp: old.passportExp?.slice(0, 10),
        ...patch });
      if (ids && !ids.includes(input.shopId)) throw new ApiError(403, "ACCESS_DENIED");
      await assertEmployeeShop(tx, input.shopId, BigInt(user.id), Boolean(ids));
      if (ids) await assertEmployeeShop(tx, existing.shopId, BigInt(user.id), true);
      return tx.employee.update({ where: { id }, data: input, select: employeeSelect });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return jsonResponse(user.role === "SHOP_MANAGER" ? managerEmployeeResult(employee) : employee);
  } catch (error) { return employeeError(error); }
}
