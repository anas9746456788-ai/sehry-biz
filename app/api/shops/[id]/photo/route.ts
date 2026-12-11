import { ApiError, assertSameOrigin } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { shopError, shopSelect } from "@/lib/shops";
import { readUploadForm, removeImage, saveImage } from "@/lib/storage";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  let newUrl: string | undefined;
  try {
    assertSameOrigin(request);
    await requireAdmin();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(400, "INVALID_ID");
    if (!await prisma.shop.findUnique({ where: { id }, select: { id: true } })) throw new ApiError(404, "NOT_FOUND");
    const form = await readUploadForm(request);
    const file = form.get("file");
    if (!(file instanceof File) || form.getAll("file").length !== 1) throw new ApiError(400, "INVALID_UPLOAD");
    newUrl = await saveImage(file, "shops", 250 * 1024);
    const shop = await prisma.shop.update({ where: { id }, data: { photoUrl: newUrl }, select: shopSelect });
    newUrl = undefined;
    return jsonResponse(shop);
  } catch (error) {
    if (newUrl) {
      try { await removeImage(newUrl); } catch (cleanupError) { console.error("Could not remove failed shop upload:", cleanupError); }
    }
    return shopError(error);
  }
}
