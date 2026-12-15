import { ApiError, apiError } from "@/lib/api";
import { assertCompanyAccess, parseId, requireFinanceAccess } from "@/lib/auth";
import { smartMatchScore, statementLineMovement } from "@/lib/bank-reconciliation";
import { listBookCandidates } from "@/lib/bank-reconciliation-books";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireFinanceAccess();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404,"NOT_FOUND");
    const recon = await prisma.bankReconciliation.findUnique({ where:{ id }, include:{ lines:true, bankAccount:true } });
    if (!recon) throw new ApiError(404,"NOT_FOUND");
    assertCompanyAccess(user,recon.companyId);
    if (recon.bankAccount.companyId !== recon.companyId) throw new ApiError(409,"INVALID_BANK_ACCOUNT");
    const outstanding = await listBookCandidates(prisma, recon);
    const suggestions = recon.lines.filter((line)=>line.matchStatus==="UNMATCHED" && (line.debitAmount.gt(0) || line.creditAmount.gt(0))).map((line)=>{
      const direction = statementLineMovement(line).direction;
      return {
        lineId:line.id.toString(),
        suggestions:outstanding.filter((item)=>item.direction===direction).map((item)=>({
          ...item,
          score:smartMatchScore({
            txnDate:line.txnDate,description:line.description,referenceNo:line.referenceNo,
            debitAmount:line.debitAmount,creditAmount:line.creditAmount,
          },item),
        })).filter((item)=>item.score>0).sort((a,b)=>b.score-a.score).slice(0,3),
      };
    });
    return jsonResponse({ items:outstanding, suggestions },{headers:{"Cache-Control":"no-store"}});
  } catch (error) { return apiError(error); }
}
