"use client";

import { useCallback, useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass } from "@/components/company-shared";

export function AlertsApprovalsSettings(){
  const {language}=useLanguage(),ar=language==="ar",t=(en:string,arabic:string)=>ar?arabic:en;
  const [companies,setCompanies]=useState<{id:string;nameEn:string;nameAr:string}[]>([]);
  const [companyId,setCompanyId]=useState("");
  const [alertRules,setAlertRules]=useState({cashVarianceThreshold:"50",codPendingMaxHours:"24",depositVerifyMaxHours:"48",missingSalesAlertEnabled:true,overdueBillAlertDays:"0"});
  const [approvalRules,setApprovalRules]=useState<Record<string,{minAmountThreshold:string;requireAccountantStep:boolean;requireAdminStep:boolean;isActive:boolean}>>({});
  const [error,setError]=useState("");
  const load=useCallback(async()=>{
    const c=await fetch("/api/companies",{cache:"no-store"});
    if(c.ok)setCompanies(await c.json());
  },[]);
  useEffect(()=>{const timer=window.setTimeout(()=>{void load();},0);return()=>window.clearTimeout(timer);},[load]);
  async function save(){
    setError("");
    if(!companyId)return;
    const response=await fetch("/api/operational-settings",{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify({companyId,alertRules,approvalRules})});
    if(!response.ok){const body=await response.json() as {error?:string};setError(body.error||"SERVER_ERROR");}
  }
  return <section className="space-y-4"><h2 className="text-xl font-semibold">{t("Alerts & Approvals","التنبيهات والموافقات")}</h2>{error&&<p role="alert" className="text-status-danger">{error}</p>}
    <label>{t("Company","الشركة")}<select className={inputClass} value={companyId} onChange={(e)=>setCompanyId(e.target.value)}><option value="">—</option>{companies.map((company)=><option key={company.id} value={company.id}>{ar?company.nameAr:company.nameEn}</option>)}</select></label>
    <div className="grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-3">
      <label>{t("Cash variance threshold","حد فرق النقد")}<input inputMode="decimal" className={inputClass} value={alertRules.cashVarianceThreshold} onChange={(e)=>setAlertRules({...alertRules,cashVarianceThreshold:e.target.value})}/></label>
      <label>{t("COD pending hours","ساعات انتظار الدفع عند التسليم")}<input inputMode="numeric" className={inputClass} value={alertRules.codPendingMaxHours} onChange={(e)=>setAlertRules({...alertRules,codPendingMaxHours:e.target.value})}/></label>
      <label>{t("Deposit verification hours","ساعات مراجعة الإيداع")}<input inputMode="numeric" className={inputClass} value={alertRules.depositVerifyMaxHours} onChange={(e)=>setAlertRules({...alertRules,depositVerifyMaxHours:e.target.value})}/></label>
      <label>{t("Overdue payable/receivable days","أيام التأخر")}<input inputMode="numeric" className={inputClass} value={alertRules.overdueBillAlertDays} onChange={(e)=>setAlertRules({...alertRules,overdueBillAlertDays:e.target.value})}/></label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={alertRules.missingSalesAlertEnabled} onChange={(e)=>setAlertRules({...alertRules,missingSalesAlertEnabled:e.target.checked})}/>{t("Missing sales alert","تنبيه المبيعات المفقودة")}</label>
    </div>
    {(["EXPENSE","PURCHASE_BILL","PARTY_PAYMENT"] as const).map((module)=><div key={module} className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2 lg:grid-cols-4">
      <strong>{module}</strong>
      <label>{t("Minimum amount","الحد الأدنى")}<input inputMode="decimal" className={inputClass} value={approvalRules[module]?.minAmountThreshold||"0"} onChange={(e)=>{const previous=approvalRules[module]||{minAmountThreshold:"0",requireAccountantStep:true,requireAdminStep:true,isActive:true};setApprovalRules({...approvalRules,[module]:{...previous,minAmountThreshold:e.target.value}});}} /></label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={approvalRules[module]?.requireAccountantStep??true} onChange={(e)=>{const previous=approvalRules[module]||{minAmountThreshold:"0",requireAccountantStep:true,requireAdminStep:true,isActive:true};setApprovalRules({...approvalRules,[module]:{...previous,requireAccountantStep:e.target.checked}});}} />{t("Accountant step","مراجعة المحاسب")}</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={approvalRules[module]?.isActive??true} onChange={(e)=>{const previous=approvalRules[module]||{minAmountThreshold:"0",requireAccountantStep:true,requireAdminStep:true,isActive:true};setApprovalRules({...approvalRules,[module]:{...previous,isActive:e.target.checked}});}} />{t("Active","نشط")}</label>
    </div>)}
    <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={()=>void save()}>{t("Save","حفظ")}</button>
  </section>;
}
