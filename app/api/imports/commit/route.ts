import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { assertPeriodOpen } from "@/lib/fiscal-period";
import { postJournal } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { validateImportRow } from "@/lib/data-import";

export async function POST(request: Request) {
  await connection();
  try {
    assertSameOrigin(request);
    const user=await requireAdmin();
    const body=await readJson(request);
    if(!body||typeof body!=="object"||Array.isArray(body))throw new ApiError(400,"INVALID_INPUT");
    const b=body as Record<string,unknown>;
    if(typeof b.companyId!=="string"||!/^[1-9]\d*$/.test(b.companyId)||typeof b.importType!=="string"||!Array.isArray(b.rows))throw new ApiError(400,"INVALID_INPUT");
    if(!["EMPLOYEES","SUPPLIERS","CREDIT_CUSTOMERS","OPENING_BALANCES"].includes(b.importType))throw new ApiError(400,"INVALID_IMPORT_TYPE");
    const companyId=BigInt(b.companyId),importType=b.importType as "EMPLOYEES"|"SUPPLIERS"|"CREDIT_CUSTOMERS"|"OPENING_BALANCES";
    if (importType === "EMPLOYEES") {
      const rowErrors = b.rows.flatMap((row: unknown, index: number) => {
        if (!row || typeof row !== "object" || Array.isArray(row) || Object.values(row).some((value) => typeof value !== "string")) {
          return [{ rowIndex: index + 2, errors: ["Employee row must contain text values."] }];
        }
        const errors = validateImportRow("EMPLOYEES", row as Record<string, string>);
        return errors.length ? [{ rowIndex: index + 2, errors }] : [];
      });
      if (rowErrors.length) return Response.json({ error: "IMPORT_VALIDATION_FAILED", rowErrors }, { status: 400 });
    }
    const result=await prisma.$transaction(async(tx)=>{
      let imported=0,skipped=0,jobId:bigint|null=null;
      if(importType==="SUPPLIERS"){
        for(const raw of b.rows as Record<string,string>[]){
          const row=raw as Record<string,string>;
          if(!row.code||!row.nameen||!row.vattrn){skipped++;continue;}
          try{
            await tx.supplier.create({data:{nameEn:row.nameen,nameAr:row.namear||null,vatTrn:row.vattrn,phone:row.mobile||null,paymentTermsDays:Number(row.paymenttermsdays||30),openingBalance:new Prisma.Decimal(row.openingbalance||"0")}});
            imported++;
          }catch(error){if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==="P2002"){skipped++;continue;}throw error;}
        }
      }else if(importType==="CREDIT_CUSTOMERS"){
        for(const raw of b.rows as Record<string,string>[]){
          const row=raw as Record<string,string>;
          if(!row.code||!row.nameen){skipped++;continue;}
          try{
            await tx.creditCustomer.create({data:{companyId,code:row.code,nameEn:row.nameen,nameAr:row.namear||null,vatTrn:row.vattrn||null,mobile:row.mobile||null,paymentTermsDays:Number(row.paymenttermsdays||30),creditLimit:row.creditlimit?new Prisma.Decimal(row.creditlimit):null,openingBalance:new Prisma.Decimal(row.openingbalance||"0")}});
            imported++;
          }catch(error){if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==="P2002"){skipped++;continue;}throw error;}
        }
      }else if(importType==="EMPLOYEES"){
        for(const raw of b.rows as Record<string,string>[]){
          const row=raw as Record<string,string>;
          if(!row.code||!row.nameen||!row.namear||!row.shopcode||!(row.nationalid||row.nationalityid)){skipped++;continue;}
          const shop=await tx.shop.findFirst({where:{companyId,shopCode:row.shopcode},select:{id:true}});
          if(!shop){skipped++;continue;}
          const nationality=await tx.nationality.findFirst({where:{isoCode:"SA"},select:{id:true}});
          const position=await tx.jobPosition.findFirst({where:{isActive:true},select:{id:true}});
          if(!nationality||!position){skipped++;continue;}
          try{
            await tx.employee.create({data:{empCode:row.code,shopId:shop.id,nameEn:row.nameen,nameAr:row.namear,nationalityId:nationality.id,jobPositionId:position.id,phoneCode:"+966",phone:row.mobile||"",nationalIdNo:row.nationalid||row.nationalityid,bankIban:row.iban||null,bankShortCode:row.bankcode||null,joiningDate:row.joiningdate?new Date(`${row.joiningdate}T00:00:00.000Z`):null,isSaudiNational:row.saudi==="true"||row.saudi==="1",gosiExcluded:false,approvalStatus:"APPROVED",submittedBy:BigInt(user.id),basicSalary:new Prisma.Decimal(row.basic),housingAllowance:new Prisma.Decimal(row.housing||"0"),transportAllowance:new Prisma.Decimal(row.transport||"0"),otherAllowances:new Prisma.Decimal(row.otherallowance||"0")}});
            imported++;
          }catch(error){if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==="P2002"){skipped++;continue;}throw error;}
        }
      }else{
        let debit=new Prisma.Decimal(0),credit=new Prisma.Decimal(0);
        let asOf:Date|null=null;
        const lines:{accountCode:string;shopCode:string|null;debit:Prisma.Decimal;credit:Prisma.Decimal}[]=[];
        for(const raw of b.rows as Record<string,string>[]){
          const row=raw as Record<string,string>;
          const d=new Prisma.Decimal(row.debit||"0"),c=new Prisma.Decimal(row.credit||"0");
          if(!row.accountcode||d.isNegative()||c.isNegative()){skipped++;continue;}
          if(!asOf&&row.asofdate){asOf=new Date(`${row.asofdate}T00:00:00.000Z`);}
          debit=debit.plus(d);credit=credit.plus(c);lines.push({accountCode:row.accountcode,shopCode:row.shopcode||null,debit:d,credit:c});
        }
        if(!asOf||!debit.equals(credit))throw new ApiError(400,"OPENING_BALANCE_UNBALANCED");
        await assertPeriodOpen(tx,companyId,asOf);
        const draftJob=await tx.dataImportJob.create({data:{companyId,importType,fileName:typeof b.fileName==="string"?b.fileName:"opening-balances.xlsx",totalRows:Array.isArray(b.rows)?b.rows.length:0,importedRows:0,skippedRows:0,status:"PREVIEWED",importedById:BigInt(user.id)}});
        jobId=draftJob.id;
        const journalLines:{accountCode:string;debit:Prisma.Decimal;credit:Prisma.Decimal;shopId:bigint|null;narration:string}[]=[];
        for(const line of lines){
          let shopId:null|bigint=null;
          if(line.shopCode){
            const shop=await tx.shop.findFirst({where:{companyId,shopCode:line.shopCode},select:{id:true}});
            if(!shop)throw new ApiError(400,"INVALID_SHOP");
            shopId=shop.id;
          }
          journalLines.push({accountCode:line.accountCode,debit:line.debit,credit:line.credit,shopId,narration:"Opening balance import"});
        }
        await postJournal(tx,{companyId,entryDate:asOf,refTable:"opening_balances",refId:draftJob.id,description:"Opening balance import",postedBy:BigInt(user.id),lines:journalLines});
        imported=lines.length;
      }
      const job=jobId ? await tx.dataImportJob.update({where:{id:jobId},data:{importedRows:imported,skippedRows:skipped,status:"COMPLETED"}})
        : await tx.dataImportJob.create({data:{companyId,importType,fileName:typeof b.fileName==="string"?b.fileName:"import.xlsx",totalRows:Array.isArray(b.rows)?b.rows.length:0,importedRows:imported,skippedRows:skipped,status:"COMPLETED",importedById:BigInt(user.id)}});
      await tx.auditLog.create({data:{userId:BigInt(user.id),tableName:"data_import_jobs",recordId:job.id,action:"IMPORT_COMMIT",newValuesJson:{importType,importedRows:imported,skippedRows:skipped}}});
      return {imported,skipped,jobId:job.id.toString()};
    });
    return jsonResponse(result);
  }catch(error){return apiError(error);}
}
import { connection } from "next/server";
