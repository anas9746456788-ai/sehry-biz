import { ApiError, apiError } from "@/lib/api";
import { assertCompanyAccess, parseId, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireFinanceAccess();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404,"NOT_FOUND");
    const recon = await prisma.bankReconciliation.findUnique({
      where:{id},
      include:{bankAccount:true,lines:{orderBy:[{txnDate:"asc"},{id:"asc"}]}},
    });
    if (!recon) throw new ApiError(404,"NOT_FOUND");
    assertCompanyAccess(user,recon.companyId);
    return jsonResponse(recon,{headers:{"Cache-Control":"no-store"}});
  } catch (error) { return apiError(error); }
}
