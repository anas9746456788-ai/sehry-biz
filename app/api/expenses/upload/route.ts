import { apiError, ApiError, assertSameOrigin } from "@/lib/api";
import { assertCompanyAccess, getAuthorizedShopIds, requireAuth } from "@/lib/auth";
import { auditExpense, expenseSelect, managerExpense } from "@/lib/expenses";
import { prisma } from "@/lib/prisma";
import { assertSalesShop, salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { readUploadForm, removeImage, saveExpenseDocument } from "@/lib/storage";

export async function POST(request: Request) {
  let url: string | undefined;
  try {
    assertSameOrigin(request);
    const user = await requireAuth(), manager = user.role === "SHOP_MANAGER", form = await readUploadForm(request);
    const idValue = form.get("expenseId"), file = form.get("file");
    if (typeof idValue !== "string" || !(file instanceof File) || form.getAll("file").length !== 1) throw new ApiError(400, "INVALID_UPLOAD");
    const id = salesId(idValue), existing = await prisma.companyExpense.findUnique({ where: { id }, select: { shopId: true, companyId: true } });
    if (!existing) throw new ApiError(404, "NOT_FOUND");
    assertCompanyAccess(user, existing.companyId);
    if (manager && (!existing.shopId || !(await getAuthorizedShopIds(BigInt(user.id))).includes(existing.shopId))) throw new ApiError(403, "ACCESS_DENIED");
    url = await saveExpenseDocument(file); const savedUrl = url;
    const row = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM company_expenses WHERE id = ${id} FOR UPDATE`;
      const old = await tx.companyExpense.findUnique({ where: { id }, select: expenseSelect });
      if (!old) throw new ApiError(404, "NOT_FOUND");
      if (manager) { if (!old.shopId) throw new ApiError(403, "ACCESS_DENIED"); await assertSalesShop(tx, old.shopId, BigInt(user.id), true); }
      if (old.isLocked) throw new ApiError(409, "EXPENSE_LOCKED");
      const result = await tx.companyExpense.update({ where: { id }, data: { receiptUrl: savedUrl }, select: expenseSelect });
      await auditExpense(tx, BigInt(user.id), "EXPENSE_DOC_UPDATED", result, old); return result;
    });
    url = undefined;
    return jsonResponse(manager ? managerExpense(row) : row);
  } catch (error) {
    if (url) { try { await removeImage(url); } catch (cleanupError) { console.error("Could not remove failed expense upload:", cleanupError); } }
    return apiError(error);
  }
}
