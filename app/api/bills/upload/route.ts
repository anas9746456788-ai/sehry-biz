import { ApiError, assertSameOrigin } from "@/lib/api";
import { assertCompanyAccess, getAuthorizedShopIds, requireFinanceAccess } from "@/lib/auth";
import { auditBill, billError, billSelect, managerBill } from "@/lib/bills";
import { prisma } from "@/lib/prisma";
import { assertSalesShop, salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { readUploadForm, removeImage, saveBillDocument } from "@/lib/storage";

export async function POST(request: Request) {
  let url: string | undefined;
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess(), form = await readUploadForm(request);
    const idValue = form.get("billId"), file = form.get("file");
    if (typeof idValue !== "string" || !(file instanceof File) || form.getAll("file").length !== 1) throw new ApiError(400, "INVALID_UPLOAD");
    const id = salesId(idValue), manager = user.role === "SHOP_MANAGER";
    const existing = await prisma.purchaseBill.findUnique({ where: { id }, select: { shopId: true, companyId: true } });
    if (!existing) throw new ApiError(404, "NOT_FOUND");
    assertCompanyAccess(user, existing.companyId);
    if (manager && !(await getAuthorizedShopIds(BigInt(user.id))).includes(existing.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    url = await saveBillDocument(file);
    const savedUrl = url;
    const bill = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_bills WHERE id = ${id} FOR UPDATE`;
      const old = await tx.purchaseBill.findUnique({ where: { id }, select: billSelect });
      if (!old) throw new ApiError(404, "NOT_FOUND");
      await assertSalesShop(tx, old.shopId, BigInt(user.id), manager);
      if (old.isLocked) throw new ApiError(409, "BILL_LOCKED");
      const result = await tx.purchaseBill.update({ where: { id }, data: { billPhotoUrl: savedUrl }, select: billSelect });
      await auditBill(tx, BigInt(user.id), "BILL_DOC_UPDATED", result, old);
      return result;
    });
    url = undefined;
    return jsonResponse(manager ? managerBill(bill) : bill);
  } catch (error) {
    if (url) { try { await removeImage(url); } catch (cleanupError) { console.error("Could not remove failed bill upload:", cleanupError); } }
    return billError(error);
  }
}
