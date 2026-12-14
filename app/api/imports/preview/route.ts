import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { readUploadForm } from "@/lib/storage";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { parseCsv, validateImportRow, validateMoney, type ImportType } from "@/lib/data-import";

export async function POST(request: Request) {
  await connection();
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const form = await readUploadForm(request);
    const companyIdValue=form.get("companyId"),importTypeValue=form.get("importType"),file=form.get("file");
    if(typeof companyIdValue!=="string"||!/^[1-9]\d*$/.test(companyIdValue)||typeof importTypeValue!=="string"||!(file instanceof File))throw new ApiError(400,"INVALID_INPUT");
    const companyId=BigInt(companyIdValue);
    const importType=importTypeValue as ImportType;
    if(!["EMPLOYEES","SUPPLIERS","CREDIT_CUSTOMERS","OPENING_BALANCES"].includes(importType))throw new ApiError(400,"INVALID_IMPORT_TYPE");
    let rows:{rowIndex:number;cells:Record<string,string>}[]=[];
    if(file.name.toLowerCase().endsWith(".xlsx")){
      const ExcelJS=(await import("exceljs")).default;
      const workbook=new ExcelJS.Workbook();
      await workbook.xlsx.load(await file.arrayBuffer());
      const sheet=workbook.worksheets[0];
      if(!sheet||sheet.rowCount>5001)throw new ApiError(400,"INVALID_XLSX");
      const headers=(sheet.getRow(1).values as unknown[]).slice(1).map((value)=>String(value??"").trim().toLowerCase().replace(/[^a-z0-9]/g,""));
      for(let r=2;r<=sheet.rowCount;r++){
        const values=(sheet.getRow(r).values as unknown[]).slice(1);
        rows.push({rowIndex:r,cells:Object.fromEntries(headers.map((header,i)=>[header,String(values[i]??"").trim()]))});
      }
    }else if(file.name.toLowerCase().endsWith(".csv")){
      rows=parseCsv(await file.text());
    }else throw new ApiError(400,"INVALID_FILE");
    const preview=rows.map((row)=>{
      const errors=validateImportRow(importType,row.cells);
      if(importType==="OPENING_BALANCES"){
        const debit=validateMoney(row.cells.debit),credit=validateMoney(row.cells.credit);
        if(!debit||!credit||debit.isNegative()||credit.isNegative())errors.push("Debit and credit must be valid non-negative amounts.");
      }
      return {rowIndex:row.rowIndex,cells:row.cells,status:errors.length?"Error":"Valid",errors};
    });
    let openingBalanceCheck: {debit:string;credit:string;balanced:boolean}|null=null;
    if(importType==="OPENING_BALANCES"){
      let debit=new Prisma.Decimal(0),credit=new Prisma.Decimal(0);
      for(const row of preview){
        if(row.status==="Valid"){
          debit=debit.plus(validateMoney(row.cells.debit)!);
          credit=credit.plus(validateMoney(row.cells.credit)!);
        }
      }
      openingBalanceCheck={debit:debit.toFixed(2),credit:credit.toFixed(2),balanced:debit.equals(credit)};
    }
    await prisma.dataImportJob.create({data:{companyId,importType,fileName:file.name,totalRows:rows.length,importedRows:0,skippedRows:0,status:"PREVIEWED",errorSummaryJson:{previewErrors:preview.filter((row)=>row.status==="Error").length,openingBalanceCheck},importedById:BigInt(user.id)}});
    return jsonResponse({preview,openingBalanceCheck});
  }catch(error){return apiError(error);}
}
import { connection } from "next/server";
