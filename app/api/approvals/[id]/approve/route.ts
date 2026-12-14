import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin } from "@/lib/api";
import { assertCompanyAccess, parseId, requireAdmin } from "@/lib/auth";
import { assertPeriodOpen } from "@/lib/fiscal-period";
import { postBill, postExpense, postPartyPayment } from "@/lib/accounting";
import { billStatus } from "@/lib/ap-ar";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function POST(request: Request, context:{params:Promise<{id:string}>}) {
  try {
    assertSameOrigin(request);
    const user=await requireAdmin();
    const id=parseId((await context.params).id);
    if(!id)throw new ApiError(404,"NOT_FOUND");
    const row=await prisma.$transaction(async(tx)=>{
      const request=await tx.approvalRequest.findUnique({where:{id}});
      if(!request)throw new ApiError(404,"NOT_FOUND");
      assertCompanyAccess(user,request.companyId);
      if(request.status==="APPROVED"||request.status==="REJECTED"||request.status==="CANCELLED")throw new ApiError(409,"DOUBLE_APPROVAL");
      if(request.status!== "PENDING_ACCOUNTANT" && request.status!== "PENDING_ADMIN")throw new ApiError(409,"INVALID_APPROVAL_TRANSITION");

      let transactionDate:Date;
      if(request.module==="EXPENSE"){
        const expense=await tx.companyExpense.findUnique({where:{id:request.recordId},select:{expenseDate:true,approvalStatus:true,isLocked:true}});
        if(!expense)throw new ApiError(404,"NOT_FOUND");
        transactionDate=expense.expenseDate;
        await assertPeriodOpen(tx,request.companyId,transactionDate);
        await tx.companyExpense.update({where:{id:request.recordId},data:{approvalStatus:"APPROVED"}});
        await tx.companyExpense.update({where:{id:request.recordId},data:{isLocked:true}});
        await postExpense(tx,request.recordId,BigInt(user.id));
      }else if(request.module==="PURCHASE_BILL"){
        const bill=await tx.purchaseBill.findUnique({where:{id:request.recordId},select:{billDate:true,approvalStatus:true,isLocked:true}});
        if(!bill)throw new ApiError(404,"NOT_FOUND");
        transactionDate=bill.billDate;
        await assertPeriodOpen(tx,request.companyId,transactionDate);
        await tx.purchaseBill.update({where:{id:request.recordId},data:{approvalStatus:"APPROVED"}});
        await tx.purchaseBill.update({where:{id:request.recordId},data:{isLocked:true}});
        await postBill(tx,request.recordId,BigInt(user.id));
      }else{
        const payment=await tx.partyPayment.findUnique({where:{id:request.recordId},select:{id:true,paymentDate:true,approvalStatus:true,direction:true,amount:true,companyId:true,supplierId:true,creditCustomerId:true}});
        if(!payment)throw new ApiError(404,"NOT_FOUND");
        transactionDate=payment.paymentDate;
        await assertPeriodOpen(tx,request.companyId,transactionDate);
        let allocations: {billId?:string;creditInvoiceId?:string;allocatedAmount:string}[]=[];
        try{
          const parsed=JSON.parse(request.summaryText) as {allocations?:typeof allocations};
          if(Array.isArray(parsed.allocations))allocations=parsed.allocations;
        }catch{allocations=[];}
        for(const item of allocations){
          const allocated=new Prisma.Decimal(item.allocatedAmount);
          if(allocated.lte(0))throw new ApiError(400,"INVALID_ALLOCATION");
          if(item.billId){
            const billId=BigInt(item.billId);
            const bill=await tx.purchaseBill.findUnique({where:{id:billId},select:{id:true,companyId:true,supplierId:true,totalAmount:true,paidAmount:true}});
            if(!bill||bill.companyId!==request.companyId||bill.supplierId!==payment.supplierId)throw new ApiError(403,"ACCESS_DENIED");
            if(bill.paidAmount.plus(allocated).gt(bill.totalAmount))throw new ApiError(400,"OVERPAYMENT");
            const paid=bill.paidAmount.plus(allocated);
            await tx.partyPaymentAllocation.create({data:{partyPaymentId:payment.id,billId,allocatedAmount:allocated}});
            await tx.purchaseBill.update({where:{id:billId},data:{paidAmount:paid,balanceDue:bill.totalAmount.minus(paid),paymentStatus:billStatus(paid,bill.totalAmount)}});
          }else if(item.creditInvoiceId){
            const invoiceId=BigInt(item.creditInvoiceId);
            const invoice=await tx.creditInvoice.findUnique({where:{id:invoiceId},select:{id:true,companyId:true,creditCustomerId:true,totalAmount:true,paidAmount:true,status:true}});
            if(!invoice||invoice.companyId!==request.companyId||invoice.creditCustomerId!==payment.creditCustomerId)throw new ApiError(403,"ACCESS_DENIED");
            if(invoice.status==="DRAFT"||invoice.status==="VOID")throw new ApiError(409,"INVOICE_NOT_POSTED");
            if(invoice.paidAmount.plus(allocated).gt(invoice.totalAmount))throw new ApiError(400,"OVERPAYMENT");
            const paid=invoice.paidAmount.plus(allocated);
            await tx.partyPaymentAllocation.create({data:{partyPaymentId:payment.id,creditInvoiceId:invoiceId,allocatedAmount:allocated}});
            await tx.creditInvoice.update({where:{id:invoiceId},data:{paidAmount:paid,status:paid.gte(invoice.totalAmount)?"PAID":"PARTIAL"}});
          }
        }
        await tx.partyPayment.update({where:{id:request.recordId},data:{approvalStatus:"APPROVED"}});
        await postPartyPayment(tx,request.recordId,BigInt(user.id));
      }
      const updated=await tx.approvalRequest.update({where:{id},data:{status:"APPROVED",adminDecidedById:BigInt(user.id),adminDecidedAt:new Date(),currentStep:3}});
      await tx.approvalActionLog.create({data:{requestId:id,actorId:BigInt(user.id),actorRoleCode:"FULL_ACCESS_ADMIN",action:"ADMIN_APPROVED",comment:null}});
      await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"approval_requests",recordId:id,action:"APPR_APPROVE",newValuesJson:{module:request.module,status:"APPROVED",transactionDate:transactionDate.toISOString()}}});
      return updated;
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:60000});
    return jsonResponse(row);
  }catch(error){return apiError(error);}
}
