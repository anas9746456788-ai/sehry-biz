import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { enforceSlotScope, getAuthorizedShopIds, parseId, rejectAccountant, requireAuth, restrictedShopIds } from "@/lib/auth";
import { assertEmployeeShop, assertManagerEmployeeInput, employeeError, employeeSelect, employmentStatuses, managerEmployeeResult, nextEmployeeCode, parseEmployeeInput } from "@/lib/employees";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireAuth();
    const params = new URL(request.url).searchParams;
    const scope = params.get("scope") || "all", shop = params.get("shopId") || "";
    const approval = params.get("approvalStatus") || "", status = params.get("employmentStatus") || "";
    const search = (params.get("search") || "").trim();
    const shopId = shop ? parseId(shop) : null;
    if (!["all", "slot1", "slot2"].includes(scope) || (shop && !shopId) ||
      (approval && !["PENDING_ADMIN_APPROVAL", "APPROVED", "REJECTED"].includes(approval)) ||
      (status && !employmentStatuses.some((item) => item === status)) || search.length > 200) throw new ApiError(400, "INVALID_FILTER");
    enforceSlotScope(user, scope);
    const ids = await restrictedShopIds(user);
    if (ids && shopId && !ids.includes(shopId)) throw new ApiError(403, "ACCESS_DENIED");
    const where: Prisma.EmployeeWhereInput = {
      ...(ids ? { shopId: { in: ids } } : {}), ...(shopId ? { AND: { shopId } } : {}),
      ...(scope !== "all" ? { shop: { company: { companySlot: scope === "slot1" ? 1 : 2 } } } : {}),
      ...(approval ? { approvalStatus: approval } : {}), ...(status ? { employmentStatus: status } : {}),
      ...(search ? { OR: ["empCode", "nameEn", "nameAr", "nationalIdNo", "phone"].map((key) => ({ [key]: { contains: search, mode: "insensitive" } })) } : {}),
    };
    const rows = await prisma.employee.findMany({ where, select: employeeSelect, orderBy: { id: "desc" } });
    const projected = user.role === "SHOP_MANAGER" ? rows.map((row) => ({
      id: row.id, empCode: row.empCode, shopId: row.shopId, nameEn: row.nameEn, nameAr: row.nameAr,
      approvalStatus: row.approvalStatus, employmentStatus: row.employmentStatus, createdAt: row.createdAt,
      shop: row.shop,
    })) : rows;
    return jsonResponse(projected, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAuth();
    rejectAccountant(user);
    const manager = user.role === "SHOP_MANAGER";
    const body = await readJson(request);
    if (manager) assertManagerEmployeeInput(body);
    const input = parseEmployeeInput(manager ? { ...(body as Record<string, unknown>), paymentMethod: "WPS_BANK" } : body);
    if (manager && !(await getAuthorizedShopIds(BigInt(user.id))).includes(input.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    const employee = await prisma.$transaction(async (tx) => {
      const empCode = await nextEmployeeCode(tx);
      await assertEmployeeShop(tx, input.shopId, BigInt(user.id), manager);
      return tx.employee.create({ data: { ...input, empCode, submittedBy: BigInt(user.id),
        approvalStatus: "PENDING_ADMIN_APPROVAL", basicSalary: 0, housingAllowance: 0, transportAllowance: 0, otherAllowances: 0,
        ...(manager ? { gosiApplicable: false, employmentStatus: "INACTIVE" } : {}) },
        select: employeeSelect });
    });
    return jsonResponse(manager ? managerEmployeeResult(employee) : employee, { status: 201 });
  } catch (error) { return employeeError(error); }
}
