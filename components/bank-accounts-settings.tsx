"use client";

import { useCallback, useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass } from "@/components/company-shared";
import type { Company } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";

type BankAccount = {
  id:string; companyId:string; nameEn:string; nameAr:string; bankName:string; accountNumber:string; iban:string;
  openingBalance:string; openingBalanceDate:string; isActive:boolean; company:Company;
};

export function BankAccountsSettings() {
  const { language } = useLanguage(), ar = language==="ar";
  const t=(en:string,arabic:string)=>ar?arabic:en;
  const [companies,setCompanies]=useState<Company[]>([]);
  const [rows,setRows]=useState<BankAccount[]>([]);
  const [companyId,setCompanyId]=useState("");
  const [error,setError]=useState("");
  const [form,setForm]=useState({companyId:"",nameEn:"",nameAr:"",bankName:"",accountNumber:"",iban:"",openingBalance:"0",openingBalanceDate:new Date().toISOString().slice(0,10),isActive:true});

  const load=useCallback(async () => {
    try {
      const [companyResponse, accountResponse]=await Promise.all([fetch("/api/companies",{cache:"no-store"}),fetch("/api/bank-accounts",{cache:"no-store"})]);
      if (!companyResponse.ok || !accountResponse.ok) throw new Error("LOAD_FAILED");
      setCompanies(await companyResponse.json());
      setRows(await accountResponse.json());
    } catch { setError(ar ? "تعذر تحميل الحسابات البنكية." : "Could not load bank accounts."); }
  },[ar]);
  useEffect(()=>{const timer=window.setTimeout(()=>{void load();},0);return()=>window.clearTimeout(timer);},[load]);

  async function save() {
    setError("");
    try {
      const response=await fetch("/api/bank-accounts",{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify(form)});
      if (!response.ok) { const body=await response.json() as {error?:string}; throw new Error(body.error||"SERVER_ERROR"); }
      await load();
      setForm({...form,nameEn:"",nameAr:"",bankName:"",accountNumber:"",iban:"",openingBalance:"0"});
    } catch (cause) { setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
  }

  async function excel() {
    await exportToXlsx({fileName:"bank-accounts",sheetName:"Bank Accounts",columns:[
      {key:"company",header:t("Company","الشركة")},{key:"nameEn",header:t("Account","الحساب")},
      {key:"bankName",header:t("Bank","البنك")},{key:"accountNumber",header:t("Account number","رقم الحساب")},
      {key:"iban",header:"IBAN"},{key:"openingBalance",header:t("Opening balance","الرصيد الافتتاحي")},
      {key:"status",header:t("Status","الحالة")},
    ],rows:rows.filter((row)=>!companyId||row.companyId===companyId).map((row)=>({
      company:ar?row.company.nameAr:row.company.nameEn,nameEn:ar?row.nameAr:row.nameEn,bankName:row.bankName,
      accountNumber:row.accountNumber,iban:row.iban,openingBalance:row.openingBalance,status:row.isActive?t("Active","نشط"):t("Inactive","غير نشط"),
    }))});
  }

  const visible=rows.filter((row)=>!companyId||row.companyId===companyId);
  return <section className="space-y-4">
    <div className="flex flex-wrap justify-between gap-2"><h2 className="text-xl font-semibold">{t("Bank Accounts","الحسابات البنكية")}</h2>
      <div className="flex gap-2"><button type="button" className={buttonClass} onClick={()=>void excel()}>{t("Export Excel","تصدير Excel")}</button>
      <button type="button" className={buttonClass} onClick={()=>exportToPdf()}>{t("Print","طباعة")}</button></div></div>
    {error&&<p role="alert" className="text-status-danger">{error}</p>}
    <div className="grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
      <label>{t("Company","الشركة")}<select className={inputClass} value={form.companyId} onChange={(e)=>setForm({...form,companyId:e.target.value})}><option value="">—</option>{companies.map((company)=><option key={company.id} value={company.id}>{ar?company.nameAr:company.nameEn}</option>)}</select></label>
      <label>{t("Account name (English)","اسم الحساب بالإنجليزية")}<input className={inputClass} value={form.nameEn} onChange={(e)=>setForm({...form,nameEn:e.target.value})}/></label>
      <label>{t("Account name (Arabic)","اسم الحساب بالعربية")}<input dir="rtl" className={inputClass} value={form.nameAr} onChange={(e)=>setForm({...form,nameAr:e.target.value})}/></label>
      <label>{t("Bank","البنك")}<input className={inputClass} value={form.bankName} onChange={(e)=>setForm({...form,bankName:e.target.value})}/></label>
      <label>{t("Account number","رقم الحساب")}<input className={inputClass} inputMode="numeric" value={form.accountNumber} onChange={(e)=>setForm({...form,accountNumber:e.target.value})}/></label>
      <label>IBAN<input className={inputClass} inputMode="text" value={form.iban} maxLength={24} onChange={(e)=>setForm({...form,iban:e.target.value.toUpperCase()})}/></label>
      <label>{t("Opening balance","الرصيد الافتتاحي")}<input className={inputClass} inputMode="decimal" value={form.openingBalance} onChange={(e)=>setForm({...form,openingBalance:e.target.value})}/></label>
      <label>{t("Opening date","تاريخ الافتتاح")}<input type="date" className={inputClass} value={form.openingBalanceDate} onChange={(e)=>setForm({...form,openingBalanceDate:e.target.value})}/></label>
      <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={()=>void save()}>{t("Create","إنشاء")}</button>
    </div>
    <label>{t("Company filter","تصفية الشركة")}<select className={inputClass} value={companyId} onChange={(e)=>setCompanyId(e.target.value)}><option value="">{t("All","الكل")}</option>{companies.map((company)=><option key={company.id} value={company.id}>{ar?company.nameAr:company.nameEn}</option>)}</select></label>
    <PrintLayout title={t("Bank Accounts","الحسابات البنكية")} signatures={true}>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr>{[t("Company","الشركة"),t("Account","الحساب"),t("Bank","البنك"),t("Account number","رقم الحساب"),"IBAN",t("Opening balance","الرصيد الافتتاحي")].map((h)=><th className="border p-2" key={h}>{h}</th>)}</tr></thead>
      <tbody>{visible.map((row)=><tr key={row.id}><td className="border p-2">{ar?row.company.nameAr:row.company.nameEn}</td><td className="border p-2">{ar?row.nameAr:row.nameEn}</td><td className="border p-2">{row.bankName}</td><td className="border p-2 tabular-nums">{row.accountNumber}</td><td className="border p-2 tabular-nums">{row.iban}</td><td className="border p-2 tabular-nums">{row.openingBalance}</td></tr>)}</tbody></table></div>
    </PrintLayout>
  </section>;
}
