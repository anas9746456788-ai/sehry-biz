import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";
import { assertCompanyAccess, parseId, requireFinanceAccess } from "@/lib/auth";
import { smartMatchScore } from "@/lib/bank-reconciliation";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireFinanceAccess();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404,"NOT_FOUND");
    const recon = await prisma.bankReconciliation.findUnique({ where:{ id }, include:{ lines:true } });
    if (!recon) throw new ApiError(404,"NOT_FOUND");
    assertCompanyAccess(user,recon.companyId);
    const end = new Date(recon.statementToDate); end.setUTCDate(end.getUTCDate()+1);
    const [deposits, settlements, payments, expenses, journalLines] = await Promise.all([
      prisma.cashDeposit.findMany({ where:{ companyId:recon.companyId,status:"VERIFIED",depositDate:{gte:recon.statementFromDate,lt:end}}, select:{id:true,depositDate:true,amount:true,referenceNo:true} }),
      prisma.channelSettlement.findMany({ where:{ companyId:recon.companyId,paymentDestination:"BANK",settlementDate:{gte:recon.statementFromDate,lt:end}}, select:{id:true,settlementDate:true,netReceivedAmount:true,driverOrRefName:true} }),
      prisma.partyPayment.findMany({ where:{ companyId:recon.companyId,paymentMethod:{in:["BANK_TRANSFER","CARD","CHEQUE"]},paymentDate:{gte:recon.statementFromDate,lt:end}}, select:{id:true,paymentDate:true,amount:true,referenceNo:true,direction:true} }),
      prisma.companyExpense.findMany({ where:{ companyId:recon.companyId,paymentMethod:{in:["CARD","TRANSFER"]},expenseDate:{gte:recon.statementFromDate,lt:end}}, select:{id:true,expenseCode:true,expenseDate:true,totalAmount:true,refNo:true} }),
      prisma.journalEntryLine.findMany({ where:{ journalEntry:{companyId:recon.companyId,entryDate:{gte:recon.statementFromDate,lt:end},isReversal:false}, account:{accountCode:recon.bankAccountId ? "1020" : "1020"}, debit:{gt:0}}, select:{id:true,debit:true,credit:true,journalEntry:{select:{entryDate:true,refTable:true,refId:true,voucherNo:true}}}}),
    ]);
    const items: { sourceType:string; sourceId:string; txnDate:Date; referenceNo:string|null; amount:Prisma.Decimal; direction:"IN"|"OUT"; description:string }[] = [
      ...deposits.map((x)=>({sourceType:"CASH_DEPOSIT",sourceId:x.id.toString(),txnDate:x.depositDate,referenceNo:x.referenceNo,amount:x.amount,direction:"OUT" as const,description:"Verified cash deposit"})),
      ...settlements.map((x)=>({sourceType:"CHANNEL_SETTLEMENT",sourceId:x.id.toString(),txnDate:x.settlementDate,referenceNo:x.driverOrRefName,amount:x.netReceivedAmount,direction:"IN" as const,description:"Bank settlement"})),
      ...payments.map((x)=>({sourceType:"PARTY_PAYMENT",sourceId:x.id.toString(),txnDate:x.paymentDate,referenceNo:x.referenceNo,amount:x.amount,direction:(x.direction==="INCOMING_AR"?"IN":"OUT") as "IN"|"OUT",description:"Party payment"})),
      ...expenses.map((x)=>({sourceType:"BANK_EXPENSE",sourceId:x.id.toString(),txnDate:x.expenseDate,referenceNo:x.refNo,amount:x.totalAmount,direction:"OUT" as const,description:x.expenseCode})),
      ...journalLines.map((x)=>({sourceType:"JOURNAL_LINE",sourceId:x.id.toString(),txnDate:x.journalEntry.entryDate,referenceNo:x.journalEntry.voucherNo,amount:x.debit.gt(0)?x.debit:x.credit,direction:(x.debit.gt(0)?"IN":"OUT") as "IN"|"OUT",description:x.journalEntry.refTable})),
    ];
    const matchedIds = new Set(recon.lines.filter((line)=>line.matchStatus !== "UNMATCHED").map((line)=>line.matchedSourceId));
    const outstanding = items.filter((item)=>!matchedIds.has(item.sourceId));
    const suggestions = recon.lines.filter((line)=>line.matchStatus==="UNMATCHED").map((line)=>({
      lineId:line.id.toString(),
      suggestions:outstanding.map((item)=>({
        ...item,
        score:smartMatchScore({
          txnDate:line.txnDate,description:line.description,referenceNo:line.referenceNo,
          debitAmount:line.debitAmount,creditAmount:line.creditAmount,
        },item),
      })).filter((item)=>item.score>0).sort((a,b)=>b.score-a.score).slice(0,3),
    }));
    return jsonResponse({ items:outstanding, suggestions },{headers:{"Cache-Control":"no-store"}});
  } catch (error) { return apiError(error); }
}
