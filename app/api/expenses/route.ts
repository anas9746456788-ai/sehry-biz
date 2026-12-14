import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { apiError, ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, assertShopAccess, companyScopeWhere, enforceSlotScope, getAuthorizedShopIds, requireAuth } from "@/lib/auth";
import { auditExpense, expenseData, expenseSelect, managerExpense, nextExpenseCode, parseExpense } from "@/lib/expenses";
import { prisma } from "@/lib/prisma";
import { salesDate, salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";
import { resolveApprovalSubmission } from "@/lib/approvals";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireAuth(), manager = user.role === "SHOP_MANAGER", q = new URL(request.url).searchParams;
    const ids = manager ? await getAuthorizedShopIds(BigInt(user.id)) : null;
    const requestedScope = q.get("scope") || "all", shop = q.get("shopId") || "", status = q.get("status") || "", payment = q.get("paymentMethod") || "", search = (q.get("search") || "").trim();
    if (!["all", "slot1", "slot2"].includes(requestedScope) || !["", "OPEN", "LOCKED"].includes(status) || !["", "CASH", "CARD", "TRANSFER"].includes(payment) || search.length > 200) throw new ApiError(400, "INVALID_FILTER");
    if (manager && shop === "overhead") throw new ApiError(403, "ACCESS_DENIED");
    const shopId = shop && shop !== "overhead" ? salesId(shop) : null, category = q.get("categoryId");
    if (manager && shopId && !ids?.includes(shopId)) throw new ApiError(403, "ACCESS_DENIED");
    const scope = enforceSlotScope(user, requestedScope);
    await assertShopAccess(user, shopId);
    const from = q.get("from"), to = q.get("to"), begin = from ? salesDate(from) : undefined, end = to ? salesDate(to) : undefined;
    if (begin && end && begin > end) throw new ApiError(400, "INVALID_DATE");
    const where: Prisma.CompanyExpenseWhereInput = {
      ...companyScopeWhere(user),
      ...(manager ? { shopId: { in: ids! }, shop: { userAssignments: { some: { userId: BigInt(user.id) } } } } : {}),
      ...(shop === "overhead" ? { shopId: null } : shopId ? { AND: { shopId } } : {}),
      ...(category ? { categoryId: salesId(category) } : {}), ...(scope !== "all" ? { company: { companySlot: scope === "slot1" ? 1 : 2 } } : {}),
      ...(status ? { isLocked: status === "LOCKED" } : {}), ...(payment ? { paymentMethod: payment } : {}),
      ...(begin || end ? { expenseDate: { ...(begin ? { gte: begin } : {}), ...(end ? { lte: end } : {}) } } : {}),
      ...(search ? { OR: [{ expenseCode: { contains: search, mode: "insensitive" } }, { refNo: { contains: search, mode: "insensitive" } },
        { remarks: { contains: search, mode: "insensitive" } }, { category: { nameEn: { contains: search, mode: "insensitive" } } }, { category: { nameAr: { contains: search, mode: "insensitive" } } }] } : {}),
    };
    const recent = manager && q.get("recent") === "1";
    const rows = await prisma.companyExpense.findMany({
      where, select: expenseSelect,
      orderBy: recent ? [{ createdAt: "desc" }, { id: "desc" }] : [{ expenseDate: "desc" }, { id: "desc" }],
      ...(recent ? { take: 5 } : {}),
    });
    const summary = manager ? null : rows.reduce((a, r) => ({ count: a.count + 1, net: a.net.plus(r.amountExclVat), tax: a.tax.plus(r.vatAmount), gross: a.gross.plus(r.totalAmount) }),
      { count: 0, net: new Prisma.Decimal(0), tax: new Prisma.Decimal(0), gross: new Prisma.Decimal(0) });
    return jsonResponse({ rows: manager ? rows.map(managerExpense) : rows, summary }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAuth(), manager = user.role === "SHOP_MANAGER", input = parseExpense(await readJson(request));
    if (manager && (!input.shopId || !(await getAuthorizedShopIds(BigInt(user.id))).includes(input.shopId))) throw new ApiError(403, "ACCESS_DENIED");
    assertCompanyAccess(user, input.companyId);
    await assertShopAccess(user, input.shopId);
    const result = await prisma.$transaction(async (tx) => {
      await assertPeriodOpen(tx, input.companyId!, input.expenseDate);
      const code = await nextExpenseCode(tx), data = await expenseData(tx, input, BigInt(user.id), manager);
      const row = await tx.companyExpense.create({ data: { ...data, expenseCode: code, createdBy: BigInt(user.id) }, select: expenseSelect });
      const approval = await resolveApprovalSubmission(tx,{
        submitterRole:user.role,companyId:row.companyId,shopId:row.shopId,module:"EXPENSE",recordId:row.id,amount:row.totalAmount,
        summaryText:`Expense ${row.expenseCode}`,requestedById:BigInt(user.id),
      });
      const pending = approval.status !== "APPROVED";
      const finalRow = pending ? await tx.companyExpense.update({where:{id:row.id},data:{approvalStatus:approval.status},select:expenseSelect}) : row;
      if (!pending) await auditExpense(tx, BigInt(user.id), "EXPENSE_CREATED", finalRow);
      else await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"company_expenses",recordId:row.id,action:"EXPENSE_PENDING",newValuesJson:{approvalStatus:approval.status}}});
      return finalRow;
    });
    return jsonResponse(manager ? managerExpense(result) : result, { status: 201 });
  } catch (error) { return apiError(error); }
}
