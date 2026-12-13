import { ApiError, assertSameOrigin } from "@/lib/api";
import { assertShopAccess, getAuthorizedShopIds, requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { assertSalesShop, auditSale, managerSale, salesError, salesId, salesSelect } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { readUploadForm, removeImage, saveSalesDocument } from "@/lib/storage";

export async function POST(request: Request) {
  let url: string | undefined;
  try {
    assertSameOrigin(request);
    const user = await requireAuth(), form = await readUploadForm(request);
    const idValue = form.get("saleId"), file = form.get("file");
    if (typeof idValue !== "string" || !(file instanceof File) || form.getAll("file").length !== 1) throw new ApiError(400, "INVALID_UPLOAD");
    const id = salesId(idValue);
    const existing = await prisma.dailyPosSale.findUnique({ where: { id }, select: { shopId: true } });
    if (!existing) throw new ApiError(404, "NOT_FOUND");
    const manager = user.role === "SHOP_MANAGER";
    if (manager && !(await getAuthorizedShopIds(BigInt(user.id))).includes(existing.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    await assertShopAccess(user, existing.shopId);
    url = await saveSalesDocument(file);
    const savedUrl = url;
    const sale = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM daily_pos_sales WHERE id = ${id} FOR UPDATE`;
      const old = await tx.dailyPosSale.findUnique({ where: { id }, select: salesSelect });
      if (!old) throw new ApiError(404, "NOT_FOUND");
      await assertSalesShop(tx, old.shopId, BigInt(user.id), manager);
      if (old.isLocked) throw new ApiError(409, "SALE_LOCKED");
      const updated = await tx.dailyPosSale.update({ where: { id }, data: { zReportPdfUrl: savedUrl }, select: salesSelect });
      await auditSale(tx, BigInt(user.id), "SALE_DOC_UPDATED", updated, old);
      return updated;
    });
    url = undefined;
    return jsonResponse(manager ? managerSale(sale) : sale);
  } catch (error) {
    if (url) { try { await removeImage(url); } catch (cleanupError) { console.error("Could not remove failed sales upload:", cleanupError); } }
    return salesError(error);
  }
}
