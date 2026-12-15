import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { validSaudiIban } from "@/lib/payroll-wps";
import { hasPositiveBasicSalary } from "@/lib/employees";

export type ImportType = "EMPLOYEES"|"SUPPLIERS"|"CREDIT_CUSTOMERS"|"OPENING_BALANCES";

export function parseCsv(text: string, maxRows = 5000) {
  const clean = text.replace(/^\uFEFF/, "");
  const lines = clean.split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length || lines.length > maxRows + 1) throw new ApiError(400,"INVALID_CSV");
  const parseLine=(line:string)=>{
    const out:string[]=[];let value="",quoted=false;
    for(let i=0;i<line.length;i++){
      const char=line[i];
      if(char==='\"'){if(quoted&&line[i+1]==='\"'){value+='\"';i++;}else quoted=!quoted;}
      else if(char===','&&!quoted){out.push(value.trim());value="";}
      else value+=char;
    }
    if(quoted)throw new ApiError(400,"INVALID_CSV");
    out.push(value.trim());return out;
  };
  const headers=parseLine(lines[0]).map((header)=>header.trim().toLowerCase().replace(/[^a-z0-9]/g,""));
  return lines.slice(1).map((line,rowIndex)=>({rowIndex:rowIndex+2,cells:Object.fromEntries(headers.map((header,index)=>[header,(parseLine(line)[index]??"").trim()]))}));
}

export function validateSaudiMobile(value:string){return /^\d{10}$/.test(value);}
export function validateSaudiId(value:string){return /^\d{10}$/.test(value);}
export function validateMoney(value:string){
  if(!/^[-+]?(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(value))return null;
  try{const amount=new Prisma.Decimal(value);return amount.isFinite()?amount:null;}catch{return null;}
}
export function validateImportRow(type:ImportType,row:Record<string,string>) {
  const errors:string[]=[];
  if(type==="EMPLOYEES"){
    const nationalId = row.nationalid || row.nationalityid;
    if(!row.code||!row.nameen||!row.namear||!row.shopcode||!nationalId)errors.push("Required employee fields are missing.");
    if(nationalId&&!validateSaudiId(nationalId))errors.push("Saudi ID / Iqama must contain 10 digits.");
    if(row.mobile&&!validateSaudiMobile(row.mobile))errors.push("Saudi mobile must contain 10 digits.");
    if(row.iban&&(!/^SA[0-9A-Z]{22}$/.test(row.iban)||!validSaudiIban(row.iban)))errors.push("IBAN must be a valid Saudi 24-character IBAN.");
    if(!hasPositiveBasicSalary(row.basic))errors.push("Basic salary must be greater than zero with at most two decimal places.");
    for (const key of ["housing", "transport", "otherallowance"]) {
      const amount = row[key] ? validateMoney(row[key]) : null;
      if (row[key] && (!amount || amount.isNegative())) errors.push(`${key} must be a non-negative amount with at most two decimal places.`);
    }
  }else if(type==="SUPPLIERS"){
    if(!row.code||!row.nameen||!row.vattrn)errors.push("Required supplier fields are missing.");
    if(row.mobile&&!validateSaudiMobile(row.mobile))errors.push("Saudi mobile must contain 10 digits.");
  }else if(type==="CREDIT_CUSTOMERS"){
    if(!row.code||!row.nameen)errors.push("Required customer fields are missing.");
    if(row.mobile&&!validateSaudiMobile(row.mobile))errors.push("Saudi mobile must contain 10 digits.");
  }else if(type==="OPENING_BALANCES"){
    if(!row.accountcode||!row.asofdate)errors.push("Account code and date are required.");
  }
  return errors;
}
