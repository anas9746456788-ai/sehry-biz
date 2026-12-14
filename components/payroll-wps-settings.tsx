"use client";

import { useEffect,useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass,inputClass } from "@/components/company-shared";

export function PayrollWpsSettings(){
  const {language}=useLanguage(),ar=language==="ar",t=(en:string,arabic:string)=>ar?arabic:en;
  const [companies,setCompanies]=useState<{id:string;nameEn:string;nameAr:string}[]>([]);
  const [companyId,setCompanyId]=useState("");
  const [form,setForm]=useState({saudiEmployeeGosiRate:"9.75",saudiEmployerGosiRate:"11.75",nonSaudiEmployerGosiRate:"2.00",gosiWageCap:"45000",defaultWpsBankFormat:"MUDAD_STANDARD",wpsEstablishmentId:"",wpsPayerIban:""});
  const [error,setError]=useState("");
  useEffect(()=>{const timer=window.setTimeout(()=>{void fetch("/api/companies",{cache:"no-store"}).then(async(r)=>{if(r.ok)setCompanies(await r.json());});},0);return()=>window.clearTimeout(timer);},[]);
  async function load(company:string){if(!company)return;const r=await fetch(`/api/payroll/config?companyId=${company}`,{cache:"no-store"});if(r.ok){const c=await r.json();setForm({saudiEmployeeGosiRate:String(c.saudiEmployeeGosiRate),saudiEmployerGosiRate:String(c.saudiEmployerGosiRate),nonSaudiEmployerGosiRate:String(c.nonSaudiEmployerGosiRate),gosiWageCap:String(c.gosiWageCap),defaultWpsBankFormat:String(c.defaultWpsBankFormat),wpsEstablishmentId:c.wpsEstablishmentId||"",wpsPayerIban:c.wpsPayerIban||""});}}
  async function save(){if(!companyId)return;const r=await fetch("/api/payroll/config",{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify({companyId,...form})});if(!r.ok){const b=await r.json() as {error?:string};setError(b.error||"SERVER_ERROR");}}
  return <section className="space-y-4"><h2 className="text-xl font-semibold">{t("Payroll & WPS Config","إعداد الرواتب وحماية الأجور")}</h2>{error&&<p role="alert" className="text-status-danger">{error}</p>}
    <label>{t("Company","الشركة")}<select className={inputClass} value={companyId} onChange={(e)=>{setCompanyId(e.target.value);void load(e.target.value);}}><option value="">—</option>{companies.map((company)=><option key={company.id} value={company.id}>{ar?company.nameAr:company.nameEn}</option>)}</select></label>
    <div className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2 lg:grid-cols-3">
      <label>{t("Saudi employee GOSI %","نسبة تأمينات الموظف السعودي")}<input inputMode="decimal" className={inputClass} value={form.saudiEmployeeGosiRate} onChange={(e)=>setForm({...form,saudiEmployeeGosiRate:e.target.value})}/></label>
      <label>{t("Saudi employer GOSI %","نسبة تأمينات صاحب العمل السعودي")}<input inputMode="decimal" className={inputClass} value={form.saudiEmployerGosiRate} onChange={(e)=>setForm({...form,saudiEmployerGosiRate:e.target.value})}/></label>
      <label>{t("Non-Saudi employer GOSI %","نسبة تأمينات صاحب العمل لغير السعودي")}<input inputMode="decimal" className={inputClass} value={form.nonSaudiEmployerGosiRate} onChange={(e)=>setForm({...form,nonSaudiEmployerGosiRate:e.target.value})}/></label>
      <label>{t("GOSI wage cap","حد أجر التأمينات")}<input inputMode="decimal" className={inputClass} value={form.gosiWageCap} onChange={(e)=>setForm({...form,gosiWageCap:e.target.value})}/></label>
      <label>{t("Default WPS format","صيغة حماية الأجور الافتراضية")}<select className={inputClass} value={form.defaultWpsBankFormat} onChange={(e)=>setForm({...form,defaultWpsBankFormat:e.target.value})}><option value="MUDAD_STANDARD">Mudad Standard</option><option value="AL_RAJHI">Al Rajhi</option><option value="SNB_ALAHLI">SNB / AlAhli</option><option value="RIYAD_BANK">Riyad Bank</option><option value="ALINMA">Alinma</option></select></label>
      <label>{t("Establishment ID","رقم المنشأة")}<input className={inputClass} value={form.wpsEstablishmentId} onChange={(e)=>setForm({...form,wpsEstablishmentId:e.target.value})}/></label>
      <label>{t("Payer IBAN","آيبان الدافع")}<input className={inputClass} value={form.wpsPayerIban} onChange={(e)=>setForm({...form,wpsPayerIban:e.target.value.toUpperCase()})} maxLength={24}/></label>
    </div><button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={()=>void save()}>{t("Save","حفظ")}</button>
  </section>;
}
