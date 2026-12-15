"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass } from "@/components/company-shared";

type PreviewRow={rowIndex:number;cells:Record<string,string>;status:"Valid"|"Error";errors:string[]};

export function DataImportPage(){
  const {language}=useLanguage(),ar=language==="ar",t=(en:string,arabic:string)=>ar?arabic:en;
  const [companies,setCompanies]=useState<{id:string;nameEn:string;nameAr:string}[]>([]);
  const [companyId,setCompanyId]=useState("");
  const [importType,setImportType]=useState("EMPLOYEES");
  const [fileName,setFileName]=useState("");
  const [preview,setPreview]=useState<PreviewRow[]>([]);
  const [openingCheck,setOpeningCheck]=useState<{debit:string;credit:string;balanced:boolean}|null>(null);
  const [error,setError]=useState("");
  useEffect(()=>{const timer=window.setTimeout(()=>{void fetch("/api/companies",{cache:"no-store"}).then(async(r)=>{if(r.ok)setCompanies(await r.json());});},0);return()=>window.clearTimeout(timer);},[]);
  async function upload(file:File){
    if(!companyId){setError(t("Select a company.","اختر شركة."));return;}
    setError("");setFileName(file.name);
    const form=new FormData();form.set("companyId",companyId);form.set("importType",importType);form.set("file",file);
    const r=await fetch("/api/imports/preview",{method:"POST",body:form});
    if(!r.ok){const b=await r.json() as {error?:string};setError(b.error||"SERVER_ERROR");return;}
    const data=await r.json() as {preview:PreviewRow[];openingBalanceCheck:{debit:string;credit:string;balanced:boolean}|null};
    setPreview(data.preview);setOpeningCheck(data.openingBalanceCheck);
  }
  async function commit(){
    if(!preview.length)return;
    const rows=preview.filter((row)=>row.status==="Valid").map((row)=>row.cells);
    const r=await fetch("/api/imports/commit",{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify({companyId,importType,fileName,rows})});
    if(!r.ok){const b=await r.json() as {error?:string,messageEn?:string,messageAr?:string;rowErrors?:{rowIndex:number;errors:string[]}[]};setError(b.rowErrors?.map((row)=>`${t("Row","الصف")} ${row.rowIndex}: ${row.errors.join(" ")}`).join("; ")||(ar?b.messageAr||b.error||"SERVER_ERROR":b.messageEn||b.error||"SERVER_ERROR"));return;}
    setPreview([]);setOpeningCheck(null);setError("");
  }
  function template(){
    window.open(`/api/imports/templates?type=${encodeURIComponent(importType)}`,"_blank","noopener,noreferrer");
  }
  return <section className="space-y-4"><h2 className="text-xl font-semibold">{t("Data Import","استيراد البيانات")}</h2>{error&&<p role="alert" className="text-status-danger">{error}</p>}
    <div className="grid gap-3 sm:grid-cols-3"><label>{t("Company","الشركة")}<select className={inputClass} value={companyId} onChange={(e)=>setCompanyId(e.target.value)}><option value="">—</option>{companies.map((company)=><option key={company.id} value={company.id}>{ar?company.nameAr:company.nameEn}</option>)}</select></label>
      <label>{t("Import type","نوع الاستيراد")}<select className={inputClass} value={importType} onChange={(e)=>setImportType(e.target.value)}><option value="EMPLOYEES">{t("Employees","الموظفون")}</option><option value="SUPPLIERS">{t("Suppliers","الموردون")}</option><option value="CREDIT_CUSTOMERS">{t("Credit Customers","عملاء الائتمان")}</option><option value="OPENING_BALANCES">{t("Opening Balances","الأرصدة الافتتاحية")}</option></select></label>
      <div className="flex items-end gap-2"><button type="button" className={buttonClass} onClick={template}>{t("Download Excel Template","تنزيل قالب Excel")}</button></div>
    </div>
    <label className={`${buttonClass} inline-flex cursor-pointer`}>{t("Upload CSV / Excel","رفع CSV / Excel")}<input className="hidden" type="file" accept=".csv,.xlsx" onChange={(e)=>{const file=e.target.files?.[0];if(file)void upload(file);}}/></label>
    {openingCheck&&<p className="rounded-lg border border-border p-3 tabular-nums">{t("Opening totals","إجمالي الأرصدة")}: Debit {openingCheck.debit} · Credit {openingCheck.credit} · {openingCheck.balanced?t("Balanced","متوازن"):t("Not balanced","غير متوازن")}</p>}
    {preview.length>0&&<>    <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full text-sm"><thead><tr><th className="p-3 text-start">{t("Row","الصف")}</th><th className="p-3 text-start">{t("Status","الحالة")}</th><th className="p-3 text-start">{t("Details","التفاصيل")}</th></tr></thead><tbody>{preview.map((row)=><tr key={row.rowIndex} className="border-t border-border"><td className="p-3 tabular-nums">{row.rowIndex}</td><td className="p-3">{row.status==="Valid"?t("Valid","صحيح"):t("Error","خطأ")}</td><td className="p-3">{row.errors.join(" ")||Object.values(row.cells).join(" — ")}</td></tr>)}</tbody></table></div><button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} disabled={preview.some((row)=>row.status==="Error")||(!!openingCheck&&!openingCheck.balanced)} onClick={()=>void commit()}>{t("Confirm Import","اعتماد الاستيراد")}</button></>}
  </section>;
}
