"use client";

import { useCallback, useEffect, useState } from "react";
import { useLanguage, useSessionUser } from "@/components/app-shell";
import { useCompanyLabels } from "@/components/company-labels";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";

type Period={id:string;companyId:string;name:string;startDate:string;endDate:string;status:"OPEN"|"LOCKED";lockNote:string|null;reopenReason:string|null;company:{nameEn:string;nameAr:string}};
type Company={id:string;nameEn:string;nameAr:string};

export function FiscalPeriodsPage(){
  const {language}=useLanguage(),ar=language==="ar",t=(en:string,arabic:string)=>ar?arabic:en;
  const user=useSessionUser(),isAdmin=user?.role==="FULL_ACCESS_ADMIN";
  const {lockedScope,scopeOptions,nameForSlot}=useCompanyLabels();
  const [scope,setScope]=useState(lockedScope??"all");
  const [periods,setPeriods]=useState<Period[]>([]);
  const [companyId,setCompanyId]=useState("");
  const [name,setName]=useState("");
  const [start,setStart]=useState("");
  const [end,setEnd]=useState("");
  const [reason,setReason]=useState("");
  const [readiness,setReadiness]=useState<Record<string,{openSales:number;submittedDeposits:number;draftPayroll:number;draftRecon:number;pendingApprovals:number;ready:boolean}>>({});
  const [companies,setCompanies]=useState<Company[]>([]);
  const [error,setError]=useState("");

  const load=useCallback(async ()=>{
    setError("");
    try{
      const companyResponse=await fetch("/api/companies",{cache:"no-store"});
      if(companyResponse.ok)setCompanies(await companyResponse.json());
      const params=scope==="all"?"":`?companyId=${companyId}`;
      const response=await fetch(`/api/fiscal-periods${params}`,{cache:"no-store"});
      if(!response.ok)throw new Error("LOAD_FAILED");
      const rows=await response.json() as Period[];setPeriods(rows);
      const readinessValues: Record<string,{openSales:number;submittedDeposits:number;draftPayroll:number;draftRecon:number;pendingApprovals:number;ready:boolean}>={}
      for(const period of rows){
        const r=await fetch(`/api/fiscal-periods/${period.id}/readiness`,{cache:"no-store"});
        if(r.ok) readinessValues[period.id]=await r.json();
      }
      setReadiness(readinessValues);
    }catch(cause){setError(cause instanceof Error?cause.message:"SERVER_ERROR");}
  },[scope,companyId]);
  useEffect(()=>{const timer=window.setTimeout(()=>{void load();},0);return()=>window.clearTimeout(timer);},[load]);

  async function create(){
    if(!companyId||!name||!start||!end)return;
    const response=await fetch("/api/fiscal-periods",{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify({companyId,name,startDate:start,endDate:end})});
    if(!response.ok){const body=await response.json() as {error?:string};setError(body.error||"SERVER_ERROR");return;}
    await load();
  }
  async function lock(period:Period){
    const response=await fetch(`/api/fiscal-periods/${period.id}/lock`,{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify({lockNote:""})});
    if(!response.ok){const body=await response.json() as {error?:string};setError(body.error||"PERIOD_NOT_READY");return;}
    await load();
  }
  async function reopen(period:Period){
    if(!reason.trim()){setError("REOPEN_REASON_REQUIRED");return;}
    const response=await fetch(`/api/fiscal-periods/${period.id}/reopen`,{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify({reopenReason:reason.trim()})});
    if(!response.ok){const body=await response.json() as {error?:string};setError(body.error||"SERVER_ERROR");return;}
    setReason("");await load();
  }
  async function excel(){
    await exportToXlsx({fileName:"fiscal-periods",sheetName:"Fiscal Periods",columns:[
      {key:"company",header:t("Company","الشركة")},{key:"name",header:t("Period","الفترة")},
      {key:"startDate",header:t("Start","البداية")},{key:"endDate",header:t("End","النهاية")},
      {key:"status",header:t("Status","الحالة")},{key:"lockNote",header:t("Note","ملاحظة")},
    ],rows:periods.map((period)=>({company:ar?period.company.nameAr:period.company.nameEn,name:period.name,startDate:period.startDate.slice(0,10),endDate:period.endDate.slice(0,10),status:period.status==="LOCKED"?t("Locked","مقفل"):t("Open","مفتوح"),lockNote:period.lockNote??""}))});
  }

  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">{t("Fiscal Periods","الفترات المالية")}</h2>
      <div role="group" aria-label={t("Company scope","نطاق الشركة")} className="flex gap-1 rounded-xl border border-border bg-surface p-1">
        {scopeOptions.map((value)=><button type="button" key={value} aria-pressed={(lockedScope??scope)===value} className={`rounded-lg px-3 py-2 text-sm ${(lockedScope??scope)===value?"bg-brand-navy text-brand-gold-highlight":"hover:border-brand-gold"}`} onClick={()=>setScope(value)}>{value==="all"?t("All","الكل"):nameForSlot(value==="slot1"?1:2)}</button>)}
      </div>
      <div className="flex gap-2"><button type="button" className={buttonClass} onClick={()=>void excel()}>{t("Export Excel","تصدير Excel")}</button><button type="button" className={buttonClass} onClick={()=>exportToPdf()}>{t("Print","طباعة")}</button></div>
    </div>
    {error&&<p role="alert" className="text-status-danger">{error}</p>}
    {isAdmin&&<div className="grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-5">
      <label>{t("Company","الشركة")}<select className={inputClass} value={companyId} onChange={(e)=>setCompanyId(e.target.value)}><option value="">—</option>{companies.map((company)=><option key={company.id} value={company.id}>{ar?company.nameAr:company.nameEn}</option>)}</select></label>
      <label>{t("Period","الفترة")}<input className={inputClass} placeholder="2026-12" value={name} onChange={(e)=>setName(e.target.value)}/></label>
      <label>{t("Start","البداية")}<input type="date" className={inputClass} value={start} onChange={(e)=>setStart(e.target.value)}/></label>
      <label>{t("End","النهاية")}<input type="date" className={inputClass} value={end} onChange={(e)=>setEnd(e.target.value)}/></label>
      <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={()=>void create()}>{t("Create","إنشاء")}</button>
    </div>}
    <PrintLayout title={t("Fiscal Periods Register","سجل الفترات المالية")} signatures={true}>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr>{[t("Company","الشركة"),t("Period","الفترة"),t("Start","البداية"),t("End","النهاية"),t("Status","الحالة"),t("Readiness","جاهزية الإقفال")].map((h)=><th className="border p-2" key={h}>{h}</th>)}</tr></thead>
      <tbody>{periods.map((period)=>{
        const ready=readiness[period.id];
        return <tr key={period.id}><td className="border p-2">{ar?period.company.nameAr:period.company.nameEn}</td><td className="border p-2">{period.name}</td><td className="border p-2">{period.startDate.slice(0,10)}</td><td className="border p-2">{period.endDate.slice(0,10)}</td><td className="border p-2">{period.status==="LOCKED"?t("Locked","مقفل"):t("Open","مفتوح")}</td><td className="border p-2">
          {ready?<div className="space-y-1 tabular-nums"><span>{t("Open sales","المبيعات المفتوحة")}: {ready.openSales}</span> · <span>{t("Deposits to verify","الإيداعات للمراجعة")}: {ready.submittedDeposits}</span> · <span>{t("Draft payroll","الرواتب المسودة")}: {ready.draftPayroll}</span> · <span>{t("Draft reconciliations","التسويات المسودة")}: {ready.draftRecon}</span> · <span>{t("Pending approvals","الموافقات المعلقة")}: {ready.pendingApprovals}</span></div>:t("Loading","جارٍ التحميل")}
        </td></tr>;
      })}</tbody></table></div>
    </PrintLayout>
    {isAdmin&&<div className="space-y-3">{periods.map((period)=><div key={period.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
      <strong>{period.name} — {period.status==="LOCKED"?t("Locked","مقفل"):t("Open","مفتوح")}</strong>
      {period.status==="OPEN"&&<button type="button" className={buttonClass} onClick={()=>void lock(period)}>{t("Lock","قفل")}</button>}
      {period.status==="LOCKED"&&<div className="flex gap-2"><input className={inputClass} value={reason} onChange={(e)=>setReason(e.target.value)} placeholder={t("Reopen reason","سبب إعادة الفتح")} /><button type="button" className={buttonClass} onClick={()=>void reopen(period)}>{t("Reopen","إعادة فتح")}</button></div>}
    </div>)}</div>}
  </section>;
}
