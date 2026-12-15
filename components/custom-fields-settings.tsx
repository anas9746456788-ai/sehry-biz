"use client";

import { useCallback,useEffect,useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass,inputClass } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import { exportToPdf } from "@/lib/exports";

type Definition={id:string;entityType:string;fieldKey:string;labelEn:string;labelAr:string;fieldType:string;isRequired:boolean;isActive:boolean;sortOrder:number};
export function CustomFieldsSettings(){
  const {language}=useLanguage(),ar=language==="ar",t=(en:string,arabic:string)=>ar?arabic:en;
  const [companies,setCompanies]=useState<{id:string;nameEn:string;nameAr:string}[]>([]);
  const [companyId,setCompanyId]=useState("");
  const [entityType,setEntityType]=useState("EMPLOYEE");
  const [rows,setRows]=useState<Definition[]>([]);
  const [form,setForm]=useState({fieldKey:"",labelEn:"",labelAr:"",fieldType:"TEXT",isRequired:false,isActive:true,sortOrder:"0"});
  const [error,setError]=useState("");
  async function load(){
    const c=await fetch("/api/companies",{cache:"no-store"});
    if(c.ok)setCompanies(await c.json());
  }
  const loadRows=useCallback(async()=>{
    if(!companyId)return;
    const r=await fetch(`/api/custom-fields?companyId=${companyId}&entityType=${entityType}`,{cache:"no-store"});
    if(r.ok)setRows(await r.json());
  },[companyId,entityType]);
  useEffect(()=>{const timer=window.setTimeout(()=>{void load();},0);return()=>window.clearTimeout(timer);},[]);
  useEffect(()=>{const timer=window.setTimeout(()=>{void loadRows();},0);return()=>window.clearTimeout(timer);},[loadRows]);
  async function save(){
    if(!companyId)return;
    const r=await fetch("/api/custom-fields",{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify({companyId,entityType,...form,sortOrder:Number(form.sortOrder),isRequired:form.isRequired,isActive:form.isActive})});
    if(!r.ok){const b=await r.json() as {error?:string};setError(b.error||"SERVER_ERROR");return;}
    setForm({fieldKey:"",labelEn:"",labelAr:"",fieldType:"TEXT",isRequired:false,isActive:true,sortOrder:"0"});await loadRows();
  }
  async function patch(row:Definition,changes:Partial<Definition>){
    await fetch(`/api/custom-fields/${row.id}`,{method:"PATCH",headers:{ "content-type":"application/json" },body:JSON.stringify(changes)});
    await loadRows();
  }
  return <section className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">{t("Custom Fields","حقول مخصصة")}</h2><button type="button" className={buttonClass} disabled={!companyId} onClick={() => exportToPdf()}>{t("Print", "طباعة")}</button></div>{error&&<p role="alert" className="text-status-danger">{error}</p>}
    <div className="grid gap-3 sm:grid-cols-2"><label>{t("Company","الشركة")}<select className={inputClass} value={companyId} onChange={(e)=>setCompanyId(e.target.value)}><option value="">—</option>{companies.map((company)=><option key={company.id} value={company.id}>{ar?company.nameAr:company.nameEn}</option>)}</select></label>
      <label>{t("Entity","الكيان")}<select className={inputClass} value={entityType} onChange={(e)=>setEntityType(e.target.value)}>{["EMPLOYEE","SHOP","SUPPLIER","CREDIT_CUSTOMER","BILL","EXPENSE","CREDIT_INVOICE"].map((type)=><option key={type} value={type}>{type}</option>)}</select></label></div>
    <div className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2 lg:grid-cols-6"><label>{t("Field key","مفتاح الحقل")}<input className={inputClass} value={form.fieldKey} onChange={(e)=>setForm({...form,fieldKey:e.target.value})}/></label>
      <label>{t("English label","الاسم بالإنجليزية")}<input className={inputClass} value={form.labelEn} onChange={(e)=>setForm({...form,labelEn:e.target.value})}/></label>
      <label>{t("Arabic label","الاسم بالعربية")}<input dir="rtl" className={inputClass} value={form.labelAr} onChange={(e)=>setForm({...form,labelAr:e.target.value})}/></label>
      <label>{t("Type","النوع")}<select className={inputClass} value={form.fieldType} onChange={(e)=>setForm({...form,fieldType:e.target.value})}><option value="TEXT">TEXT</option><option value="NUMBER">NUMBER</option><option value="DATE">DATE</option><option value="SELECT">SELECT</option><option value="BOOLEAN">BOOLEAN</option></select></label>
      <label>{t("Order","الترتيب")}<input inputMode="numeric" className={inputClass} value={form.sortOrder} onChange={(e)=>setForm({...form,sortOrder:e.target.value})}/></label>
      <div className="flex items-end"><button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={()=>void save()}>{t("Create","إنشاء")}</button></div></div>
    <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full text-sm"><thead><tr>{[t("Field","الحقل"),t("Type","النوع"),t("Required","إلزامي"),t("Status","الحالة"),t("Order","الترتيب")].map((h)=><th className="p-3 text-start" key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((row)=><tr key={row.id} className="border-t border-border"><td className="p-3">{ar?row.labelAr:row.labelEn}</td><td className="p-3">{row.fieldType}</td><td className="p-3"><input type="checkbox" checked={row.isRequired} onChange={(e)=>void patch(row,{isRequired:e.target.checked})}/></td><td className="p-3"><input type="checkbox" checked={row.isActive} onChange={(e)=>void patch(row,{isActive:e.target.checked})}/></td><td className="p-3"><input inputMode="numeric" className={inputClass} value={row.sortOrder} onChange={(e)=>void patch(row,{sortOrder:Number(e.target.value||0)})}/></td></tr>)}</tbody></table></div>
    {companyId && <div className="print-only"><PrintLayout title={t("Custom Fields", "الحقول المخصصة")} subtitle={entityType}>
      <table><thead><tr>{[t("Field", "الحقل"), t("Type", "النوع"), t("Required", "إلزامي"), t("Status", "الحالة"), t("Order", "الترتيب")].map((heading) => <th key={heading}>{heading}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}><td>{ar ? row.labelAr : row.labelEn}</td><td>{row.fieldType}</td><td>{row.isRequired ? t("Yes", "نعم") : t("No", "لا")}</td><td>{row.isActive ? t("Active", "نشط") : t("Inactive", "غير نشط")}</td><td data-print-numeric>{row.sortOrder}</td></tr>)}</tbody></table>
    </PrintLayout></div>}
  </section>;
}
