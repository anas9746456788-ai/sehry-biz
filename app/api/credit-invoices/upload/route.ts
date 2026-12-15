import { ApiError, assertSameOrigin, apiError } from "@/lib/api";
import { assertCompanyAccess, requireFinanceAccess } from "@/lib/auth";
import { readUploadForm, removeImage, saveCreditInvoiceAttachment } from "@/lib/storage";
import { jsonResponse } from "@/lib/serialize";

export async function POST(request: Request) {
  let url: string | undefined;
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const form = await readUploadForm(request);
    const companyIdValue = form.get("companyId"), file = form.get("file");
    if (typeof companyIdValue !== "string" || !/^[1-9]\d*$/.test(companyIdValue) || !(file instanceof File) || form.getAll("file").length !== 1) throw new ApiError(400, "INVALID_UPLOAD");
    const companyId = BigInt(companyIdValue);
    assertCompanyAccess(user, companyId);
    url = await saveCreditInvoiceAttachment(file, companyId);
    const saved = url;
    url = undefined;
    return jsonResponse({ url: saved });
  } catch (error) {
    if (url) { try { await removeImage(url); } catch (cleanupError) { console.error("Could not remove failed invoice attachment:", cleanupError); } }
    return apiError(error);
  }
}
