import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { assertEmployeeShop } from "@/lib/employees";
import { saudiToday } from "@/lib/expiry";
import { salesDate, salesId } from "@/lib/sales";

export function money(value: unknown, positive = false): Prisma.Decimal {
  if (typeof value !== "string" || !/^\d{1,13}(?:\.\d{1,2})?$/.test(value)) throw new ApiError(400, "INVALID_AMOUNT");
  const result = new Prisma.Decimal(value);
  if (positive && result.lte(0)) throw new ApiError(400, "INVALID_AMOUNT");
  return result;
}

export function bodyObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError(400, "INVALID_INPUT");
  return value as Record<string, unknown>;
}
function requiredString(value: unknown): string {
  if (typeof value !== "string" || !value) throw new ApiError(400, "INVALID_INPUT");
  return value;
}
export function remarks(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 2000) throw new ApiError(400, "INVALID_INPUT");
  return value.trim() || null;
}
export function parseAdvance(raw: unknown, manager: boolean) {
  const input = bodyObject(raw), date = salesDate(requiredString(input.date));
  if (date > saudiToday()) throw new ApiError(400, "FUTURE_ADVANCE");
  if (manager && Object.keys(input).some((key) => !["empId", "shopId", "date", "amount", "remarks"].includes(key))) throw new ApiError(403, "ACCESS_DENIED");
  const totalAmount = money(input.amount, true);
  const monthlyDeduction = manager ? new Prisma.Decimal(0) : money(input.monthlyDeduction);
  if (monthlyDeduction.gt(totalAmount)) throw new ApiError(400, "INVALID_AMOUNT");
  return { empId: salesId(requiredString(input.empId)), shopId: salesId(requiredString(input.shopId)), advanceDate: date,
    totalAmount, monthlyDeduction, remainingBalance: totalAmount, remarks: remarks(input.remarks) };
}
export function parseLeave(raw: unknown) {
  const input = bodyObject(raw), type = requiredString(input.leaveType);
  if (!["PAID", "UNPAID"].includes(type)) throw new ApiError(400, "INVALID_INPUT");
  const deductionAmount = money(input.deductionAmount);
  if (type === "PAID" && !deductionAmount.isZero()) throw new ApiError(400, "INVALID_AMOUNT");
  return { empId: salesId(requiredString(input.empId)), shopId: salesId(requiredString(input.shopId)),
    leaveDate: salesDate(requiredString(input.date)), leaveType: type, deductionAmount, remarks: remarks(input.remarks) };
}
export async function assertStaffEntry(tx: Prisma.TransactionClient, empId: bigint, shopId: bigint, userId: bigint, manager: boolean) {
  await tx.$queryRaw`SELECT id FROM employees WHERE id = ${empId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM shops WHERE id = ${shopId} FOR SHARE`;
  if (manager) await assertEmployeeShop(tx, shopId, userId, true);
  const employee = await tx.employee.findUnique({ where: { id: empId },
    select: { shopId: true, employmentStatus: true, approvalStatus: true, shop: { select: { companyId: true, status: true } } } });
  if (!employee || employee.shopId !== shopId || employee.employmentStatus !== "ACTIVE" ||
      employee.approvalStatus !== "APPROVED" || employee.shop.status !== "ACTIVE") throw new ApiError(400, "INVALID_EMPLOYEE");
  return employee;
}
export const staffEmployeeSelect = { id: true, empCode: true, nameEn: true, nameAr: true, shopId: true } satisfies Prisma.EmployeeSelect;

export function auditJson(value: { [key: string]: string | null }): Prisma.InputJsonObject { return value; }

export function calcDeduction(balance: Prisma.Decimal, amount: Prisma.Decimal): Prisma.Decimal {
  if (amount.lte(0) || amount.gt(balance)) throw new ApiError(400, "INVALID_AMOUNT");
  return balance.minus(amount);
}
