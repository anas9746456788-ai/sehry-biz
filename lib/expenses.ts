import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { calculateExpense } from "@/lib/expenses-calc";
import { assertSalesShop, salesDate, salesId } from "@/lib/sales";
import { serializeForJson } from "@/lib/serialize";

export const expenseSelect = {
  id: true, expenseCode: true, companyId: true, shopId: true, categoryId: true, empId: true, vehicleId: true, expenseDate: true,
  refNo: true, receiptUrl: true, amountExclVat: true, vatAmount: true, totalAmount: true,
  approvalStatus: true,
  paymentMethod: true, paidBy: true, remarks: true, isLocked: true, createdAt: true,
  company: { select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } },
  shop: { select: { shopCode: true, nameEn: true, nameAr: true } },
  category: { select: { nameEn: true, nameAr: true } },
} satisfies Prisma.CompanyExpenseSelect;
export type ExpenseRecord = Prisma.CompanyExpenseGetPayload<{ select: typeof expenseSelect }>;
export function managerExpense(row: ExpenseRecord) {
  return { id: row.id, expenseCode: row.expenseCode, shopId: row.shopId, categoryId: row.categoryId, expenseDate: row.expenseDate,
    refNo: row.refNo, receiptUrl: row.receiptUrl, amountExclVat: row.amountExclVat, vatAmount: row.vatAmount, totalAmount: row.totalAmount,
    paymentMethod: row.paymentMethod, paidBy: row.paidBy, remarks: row.remarks, isLocked: row.isLocked, approvalStatus: row.approvalStatus, shop: row.shop, category: row.category };
}
export function parseExpense(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const b = body as Record<string, unknown>;
  if (typeof b.shopId !== "string" || typeof b.companyId !== "string" || typeof b.categoryId !== "string" ||
      typeof b.expenseDate !== "string" || typeof b.amount !== "string" || (b.basis !== "NET" && b.basis !== "GROSS") ||
      typeof b.taxable !== "boolean" || typeof b.paymentMethod !== "string" || !["CASH", "CARD", "TRANSFER"].includes(b.paymentMethod))
    throw new ApiError(400, "INVALID_INPUT");
  function optional(key: string, max: number) {
    const value = b[key];
    if (value === undefined || value === null || value === "") return null;
    if (typeof value !== "string" || value.trim().length > max) throw new ApiError(400, "INVALID_INPUT");
    return value.trim() || null;
  }
  function optionalId(key: string) {
    const value = b[key];
    if (value === undefined) return undefined;
    if (value === null || value === "") return null;
    if (typeof value !== "string") throw new ApiError(400, "INVALID_INPUT");
    return salesId(value);
  }
  let totals;
  try { totals = calculateExpense(b.amount, b.basis, b.taxable); }
  catch (error) { if (error instanceof Error && error.message === "INVALID_BILL_AMOUNT") throw new ApiError(400, "INVALID_AMOUNT"); throw error; }
  return { shopId: b.shopId ? salesId(b.shopId) : null, companyId: b.companyId ? salesId(b.companyId) : null,
    categoryId: salesId(b.categoryId), empId: optionalId("empId"), vehicleId: optionalId("vehicleId"),
    expenseDate: salesDate(b.expenseDate), paymentMethod: b.paymentMethod,
    refNo: optional("refNo", 80), paidBy: optional("paidBy", 120), remarks: optional("remarks", 2000), totals };
}
export async function expenseData(tx: Prisma.TransactionClient, input: ReturnType<typeof parseExpense>, userId: bigint, manager: boolean,
  old?: Pick<ExpenseRecord, "companyId" | "empId" | "vehicleId">) {
  if (manager && !input.shopId) throw new ApiError(403, "ACCESS_DENIED");
  if (manager && (input.empId !== undefined || input.vehicleId !== undefined)) throw new ApiError(403, "ACCESS_DENIED");
  let companyId = input.companyId;
  if (input.shopId) {
    const shop = await assertSalesShop(tx, input.shopId, userId, manager);
    if (shop.status !== "ACTIVE") throw new ApiError(400, "INACTIVE_SHOP");
    if (companyId && companyId !== shop.companyId) throw new ApiError(400, "INVALID_COMPANY");
    companyId = shop.companyId;
  }
  if (!companyId || !await tx.company.findUnique({ where: { id: companyId }, select: { id: true } })) throw new ApiError(400, "INVALID_COMPANY");
  if (!await tx.expenseCategory.findFirst({ where: { id: input.categoryId, isActive: true }, select: { id: true } })) throw new ApiError(400, "INVALID_CATEGORY");
  const empId = input.empId === undefined ? old?.empId ?? null : input.empId;
  const vehicleId = input.vehicleId === undefined ? old?.vehicleId ?? null : input.vehicleId;
  if (empId && (old?.empId !== empId || old.companyId !== companyId)) {
    await tx.$queryRaw`SELECT id FROM employees WHERE id = ${empId} FOR SHARE`;
    const employee = await tx.employee.findUnique({ where: { id: empId }, select: { shop: { select: { companyId: true } } } });
    if (!employee || employee.shop.companyId !== companyId) throw new ApiError(400, "INVALID_EMPLOYEE");
  }
  if (vehicleId && (old?.vehicleId !== vehicleId || old.companyId !== companyId)) {
    await tx.$queryRaw`SELECT id FROM vehicles WHERE id = ${vehicleId} FOR SHARE`;
    const vehicle = await tx.vehicle.findUnique({ where: { id: vehicleId }, select: { companyId: true } });
    if (!vehicle || vehicle.companyId !== companyId) throw new ApiError(400, "INVALID_VEHICLE");
  }
  return { companyId, shopId: input.shopId, categoryId: input.categoryId, expenseDate: input.expenseDate, paymentMethod: input.paymentMethod,
    empId, vehicleId, refNo: input.refNo, paidBy: input.paidBy, remarks: input.remarks,
    amountExclVat: input.totals.net, vatAmount: input.totals.tax, totalAmount: input.totals.gross };
}
export async function nextExpenseCode(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`LOCK TABLE company_expenses IN SHARE ROW EXCLUSIVE MODE`;
  const rows = await tx.$queryRaw<{ max_code: string }[]>`SELECT COALESCE(MAX(SUBSTRING(expense_code FROM 5)::bigint), 0)::text AS max_code FROM company_expenses WHERE expense_code ~ '^EXP-[0-9]{4,16}$'`;
  const next = BigInt(rows[0].max_code) + BigInt(1);
  if (next > BigInt("9999999999999999")) throw new ApiError(409, "CODE_EXHAUSTED");
  return `EXP-${next.toString().padStart(4, "0")}`;
}
export async function auditExpense(tx: Prisma.TransactionClient, userId: bigint, action: string, row: ExpenseRecord, old?: ExpenseRecord) {
  await tx.auditLog.create({ data: { userId, tableName: "company_expenses", recordId: row.id, action,
    ...(old ? { oldValuesJson: serializeForJson(old) as Prisma.InputJsonObject } : {}), newValuesJson: serializeForJson(row) as Prisma.InputJsonObject } });
}
