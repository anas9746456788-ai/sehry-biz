import { connection } from "next/server";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { getAuthorizedShopIds, requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertStaffEntry, parseAdvance, staffEmployeeSelect } from "@/lib/staff-ledger";

export async function GET() {
  await connection();
  try {
    const user = await requireAuth();
    if (user.role !== "SHOP_MANAGER") throw new ApiError(403, "ACCESS_DENIED");
    const ids = await getAuthorizedShopIds(BigInt(user.id));
    const [employees, rows] = await prisma.$transaction([
      prisma.employee.findMany({ where: { shopId: { in: ids }, employmentStatus: "ACTIVE", approvalStatus: "APPROVED", shop: { status: "ACTIVE" } },
        select: staffEmployeeSelect, orderBy: { empCode: "asc" } }),
      prisma.salaryAdvance.findMany({ where: { shopId: { in: ids } }, select: { id: true, shopId: true, empId: true, advanceDate: true, totalAmount: true, remarks: true,
        employee: { select: { empCode: true, nameEn: true, nameAr: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 5 }),
    ]);
    return jsonResponse({ employees, rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAuth();
    if (user.role !== "SHOP_MANAGER") throw new ApiError(403, "ACCESS_DENIED");
    const input = parseAdvance(await readJson(request), true), ids = await getAuthorizedShopIds(BigInt(user.id));
    if (!ids.includes(input.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    const row = await prisma.$transaction(async (tx) => {
      const employee = await assertStaffEntry(tx, input.empId, input.shopId, BigInt(user.id), true);
      const created = await tx.salaryAdvance.create({ data: { ...input, companyId: employee.shop.companyId, createdBy: BigInt(user.id) },
        select: { id: true, shopId: true, empId: true, advanceDate: true, totalAmount: true, remarks: true } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "salary_advances", recordId: created.id, action: "CREATE",
        newValuesJson: { shopId: input.shopId.toString(), empId: input.empId.toString(), date: input.advanceDate.toISOString(), amount: input.totalAmount.toFixed(2) } } });
      return created;
    });
    return jsonResponse(row, { status: 201 });
  } catch (error) { return apiError(error); }
}
