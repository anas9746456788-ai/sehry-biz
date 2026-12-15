import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { getAuthorizedShopIds, parseId, rejectAccountant, requireAuth } from "@/lib/auth";
import { assertEmployeeShop, employeeError, employeeSelect, managerEmployeeResult } from "@/lib/employees";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { readUploadForm, removeImage, saveImage } from "@/lib/storage";

const fields = ["photoUrl", "saudiIdImgUrl", "baladiyaImgUrl", "passportImgUrl"] as const;
export async function POST(request: Request) {
  let url: string | undefined;
  try {
    assertSameOrigin(request);
    const user = await requireAuth();
    rejectAccountant(user);
    const form = await readUploadForm(request);
    const file = form.get("file"), rawId = form.get("employeeId"), field = form.get("field");
    const id = typeof rawId === "string" ? parseId(rawId) : null;
    if (!id || !(file instanceof File) || form.getAll("file").length !== 1 ||
        typeof field !== "string" || !fields.some((item) => item === field)) throw new ApiError(400, "INVALID_UPLOAD");
    const ids = user.role === "SHOP_MANAGER" ? await getAuthorizedShopIds(BigInt(user.id)) : null;
    const existing = await prisma.employee.findUnique({ where: { id }, select: { shopId: true, approvalStatus: true } });
    if (!existing) throw new ApiError(404, "NOT_FOUND");
    if (ids && (!ids.includes(existing.shopId) || existing.approvalStatus === "APPROVED")) throw new ApiError(403, "ACCESS_DENIED");
    url = await saveImage(file, "employees", 250 * 1024);
    const employee = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id} FOR UPDATE`;
      const current = await tx.employee.findUnique({ where: { id }, select: { shopId: true, approvalStatus: true } });
      if (!current) throw new ApiError(404, "NOT_FOUND");
      if (ids && (!ids.includes(current.shopId) || current.approvalStatus === "APPROVED")) throw new ApiError(403, "ACCESS_DENIED");
      if (ids) await assertEmployeeShop(tx, current.shopId, BigInt(user.id), true);
      return tx.employee.update({ where: { id }, data: { [field]: url }, select: employeeSelect });
    });
    url = undefined;
    return jsonResponse(user.role === "SHOP_MANAGER" ? managerEmployeeResult(employee) : employee);
  } catch (error) {
    if (url) { try { await removeImage(url); } catch (cleanupError) { console.error("Could not remove failed employee upload:", cleanupError); } }
    return employeeError(error);
  }
}

export async function DELETE(request: Request) {
    try {
      assertSameOrigin(request);
      const user = await requireAuth(), body = await readJson(request);
      rejectAccountant(user);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
      const { employeeId, field } = body as Record<string, unknown>;
      const id = typeof employeeId === "string" ? parseId(employeeId) : null;
      if (!id || typeof field !== "string" || !fields.some((item) => item === field)) throw new ApiError(400, "INVALID_INPUT");
      const ids = user.role === "SHOP_MANAGER" ? await getAuthorizedShopIds(BigInt(user.id)) : null;
      const employee = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id} FOR UPDATE`;
        const current = await tx.employee.findUnique({ where: { id }, select: { shopId: true, approvalStatus: true } });
        if (!current) throw new ApiError(404, "NOT_FOUND");
        if (ids && (!ids.includes(current.shopId) || current.approvalStatus === "APPROVED")) throw new ApiError(403, "ACCESS_DENIED");
        if (ids) await assertEmployeeShop(tx, current.shopId, BigInt(user.id), true);
        return tx.employee.update({ where: { id }, data: { [field]: null }, select: employeeSelect });
      });
      return jsonResponse(user.role === "SHOP_MANAGER" ? managerEmployeeResult(employee) : employee);
    } catch (error) { return employeeError(error); }
}
