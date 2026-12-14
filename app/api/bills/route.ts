import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertShopAccess, companyScopeWhere, enforceSlotScope, getAuthorizedShopIds, requireFinanceAccess } from "@/lib/auth";
import { assertBillSupplier, auditBill, billData, billError, billSelect, managerBill, parseBill } from "@/lib/bills";
import { prisma } from "@/lib/prisma";
import { assertSalesShop, salesDate, salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";
import { resolveApprovalSubmission } from "@/lib/approvals";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess(), q = new URL(request.url).searchParams;
    const manager = user.role === "SHOP_MANAGER", ids = manager ? await getAuthorizedShopIds(BigInt(user.id)) : null;
    const requestedScope = q.get("scope") || "all", status = q.get("status") || "", payment = q.get("paymentMethod") || "", search = (q.get("search") || "").trim();
    if (!["all", "slot1", "slot2"].includes(requestedScope) || !["", "OPEN", "LOCKED", "PAID", "UNPAID"].includes(status) ||
        !["", "CASH", "CARD", "TRANSFER", "CREDIT"].includes(payment) || search.length > 200) throw new ApiError(400, "INVALID_FILTER");
    const shop = q.get("shopId"), supplier = q.get("supplierId"), from = q.get("from"), to = q.get("to");
    const shopId = shop ? salesId(shop) : null, supplierId = supplier ? salesId(supplier) : null;
    if (manager && shopId && !ids?.includes(shopId)) throw new ApiError(403, "ACCESS_DENIED");
    const scope = enforceSlotScope(user, requestedScope);
    await assertShopAccess(user, shopId);
    const begin = from ? salesDate(from) : undefined, end = to ? salesDate(to) : undefined;
    if (begin && end && begin > end) throw new ApiError(400, "INVALID_DATE");
    const where: Prisma.PurchaseBillWhereInput = {
      ...companyScopeWhere(user),
      ...(manager ? { shopId: { in: ids! }, shop: { userAssignments: { some: { userId: BigInt(user.id) } } } } : {}),
      ...(shopId ? { AND: { shopId } } : {}), ...(supplierId ? { supplierId } : {}),
      ...(scope !== "all" ? { company: { companySlot: scope === "slot1" ? 1 : 2 } } : {}),
      ...(status === "OPEN" || status === "LOCKED" ? { isLocked: status === "LOCKED" } : status ? { paymentStatus: status as "PAID"|"UNPAID" } : {}),
      ...(payment ? { paymentMethod: payment } : {}),
      ...(begin || end ? { billDate: { ...(begin ? { gte: begin } : {}), ...(end ? { lte: end } : {}) } } : {}),
      ...(search ? { OR: [{ billNumber: { contains: search, mode: "insensitive" } }, { supplier: { nameEn: { contains: search, mode: "insensitive" } } }, { supplier: { nameAr: { contains: search, mode: "insensitive" } } }] } : {}),
    };
    const recent = manager && q.get("recent") === "1";
    const rows = await prisma.purchaseBill.findMany({
      where, select: billSelect,
      orderBy: recent ? [{ createdAt: "desc" }, { id: "desc" }] : [{ billDate: "desc" }, { id: "desc" }],
      ...(recent ? { take: 5 } : {}),
    });
    const summary = manager ? null : rows.reduce((a, b) => ({ count: a.count + 1, net: a.net.plus(b.amountExclTax), tax: a.tax.plus(b.taxAmount), gross: a.gross.plus(b.totalAmount) }),
      { count: 0, net: new Prisma.Decimal(0), tax: new Prisma.Decimal(0), gross: new Prisma.Decimal(0) });
    return jsonResponse({ rows: manager ? rows.map(managerBill) : rows, summary }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return billError(error); }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess(), input = parseBill(await readJson(request)), manager = user.role === "SHOP_MANAGER";
    if (manager && !(await getAuthorizedShopIds(BigInt(user.id))).includes(input.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    await assertShopAccess(user, input.shopId);
    const bill = await prisma.$transaction(async (tx) => {
      const shop = await assertSalesShop(tx, input.shopId, BigInt(user.id), manager);
      await assertPeriodOpen(tx, shop.companyId, input.billDate);
      if (shop.status !== "ACTIVE") throw new ApiError(400, "INACTIVE_SHOP");
      await assertBillSupplier(tx, input);
      const result = await tx.purchaseBill.create({ data: { ...billData(input), companyId: shop.companyId, createdBy: BigInt(user.id) }, select: billSelect });
      const approval = await resolveApprovalSubmission(tx,{
        submitterRole:user.role,companyId:shop.companyId,shopId:input.shopId,module:"PURCHASE_BILL",recordId:result.id,amount:result.totalAmount,
        summaryText:`Purchase bill ${result.billNumber}`,requestedById:BigInt(user.id),
      });
      const pending=approval.status!== "APPROVED";
      const finalResult=pending?await tx.purchaseBill.update({where:{id:result.id},data:{approvalStatus:approval.status},select:billSelect}):result;
      if(!pending)await auditBill(tx,BigInt(user.id),"BILL_CREATED",finalResult);
      else await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"purchase_bills",recordId:result.id,action:"BILL_PENDING",newValuesJson:{approvalStatus:approval.status}}});
      return finalResult;
    });
    return jsonResponse(manager ? managerBill(bill) : bill, { status: 201 });
  } catch (error) { return billError(error); }
}
