import { ApiError, assertSameOrigin } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { companyError, companySelect } from "@/lib/companies";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { readUploadForm, removeImage, saveImage } from "@/lib/storage";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  let newUrl: string | undefined;
  try {
    assertSameOrigin(request);
    await requireAdmin();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(400, "INVALID_ID");
    if (!await prisma.company.findUnique({ where: { id }, select: { id: true } })) {
      throw new ApiError(404, "NOT_FOUND");
    }
    const form = await readUploadForm(request);
    const file = form.get("file");
    if (!(file instanceof File) || form.getAll("file").length !== 1) throw new ApiError(400, "INVALID_UPLOAD");
    newUrl = await saveImage(file, "company-logos");
    const company = await prisma.company.update({ where: { id }, data: { logoUrl: newUrl }, select: companySelect });
    newUrl = undefined;
    return jsonResponse(company);
  } catch (error) {
    if (newUrl) {
      try {
        await removeImage(newUrl);
      } catch (cleanupError) {
        console.error("Could not remove failed logo upload:", cleanupError);
      }
    }
    return companyError(error);
  }
}
