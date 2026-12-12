import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { parseId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export function transferId(value: string) {
  const id = parseId(value);
  if (!id) throw new ApiError(400, "INVALID_ID");
  return id;
}

export function parseDate(value: unknown, required = false): Date | null {
  if ((value === null || value === undefined || value === "") && !required) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiError(400, "INVALID_DATE");
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new ApiError(400, "INVALID_DATE");
  return date;
}

export async function listTransfers(ids: bigint[] | null, filters: { employeeId?: bigint; shopId?: bigint; slot?: number }) {
  const employees = await prisma.employee.findMany({
    where: { ...(ids === null ? {} : { shopId: { in: ids } }), ...(filters.employeeId ? { id: filters.employeeId } : {}),
      ...(filters.slot ? { shop: { company: { companySlot: filters.slot } } } : {}) },
    select: { id: true, empCode: true, nameEn: true, nameAr: true, shopId: true },
  });
  const currentIds = ids === null ? employees.map((e) => e.id) : employees.filter((e) => ids.includes(e.shopId)).map((e) => e.id);
  const where: Prisma.EmployeeTransferWhereInput = {
    ...(filters.employeeId ? { empId: filters.employeeId } : {}),
    ...(filters.slot ? { empId: { in: employees.map((e) => e.id) } } : {}),
    ...(filters.shopId ? { AND: { OR: [{ fromShopId: filters.shopId }, { toShopId: filters.shopId }] } } : {}),
    ...(ids === null ? {} : { OR: [{ empId: { in: currentIds } }, { fromShopId: { in: ids } }, { toShopId: { in: ids } }] }),
  };
  const rows = await prisma.employeeTransfer.findMany({ where, orderBy: [{ effectiveDate: "desc" }, { id: "desc" }] });
  const empIds = [...new Set(rows.map((r) => r.empId))];
  const shopIds = [...new Set(rows.flatMap((r) => [r.fromShopId, r.toShopId].filter((id): id is bigint => id !== null)))];
  const userIds = [...new Set(rows.map((r) => r.changedBy))];
  const [people, shops, users] = await Promise.all([
    prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, empCode: true, nameEn: true, nameAr: true } }),
    prisma.shop.findMany({ where: { id: { in: shopIds } }, select: { id: true, shopCode: true, nameEn: true, nameAr: true } }),
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } }),
  ]);
  return rows.map((row) => ({ ...row,
    employee: people.find((item) => item.id === row.empId) ?? null,
    fromShop: shops.find((item) => item.id === row.fromShopId) ?? null,
    toShop: shops.find((item) => item.id === row.toShopId) ?? null,
    changedByName: users.find((item) => item.id === row.changedBy)?.fullName ?? null,
  }));
}

export type TransferRecord = Awaited<ReturnType<typeof listTransfers>>[number];
