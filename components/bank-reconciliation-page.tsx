"use client";

import { useCallback, useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { useCompanyLabels } from "@/components/company-labels";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout, PrintSummary } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";

type Account={id:string; companyId:string; nameEn:string; nameAr:string; bankName:string; accountNumber:string; openingBalance:string; isActive:boolean; company:{companySlot:number}};
type Line={id:string; txnDate:string; description:string; referenceNo:string|null; debitAmount:string; creditAmount:string; matchStatus:string; matchedSourceType:string|null; matchedSourceId:string|null};
type Recon={id:string; companyId:string; bankAccountId:string; statementFromDate:string; statementToDate:string; statementOpeningBalance:string; statementClosingBalance:string; bookClosingBalance:string; differenceAmount:string; status:string; lines:Line[]; bankAccount:Account};
type BookItem={sourceType:string;sourceId:string;txnDate:string;referenceNo:string|null;amount:string;direction:string;description:string;score:number};
type Books={items:BookItem[];suggestions:{lineId:string;suggestions:BookItem[]}[]};

export function BankReconciliationPage(){
  const {language}=useLanguage(),ar=language==="ar",t=(en:string,arabic:string)=>ar?arabic:en;
  const {lockedScope,scopeOptions,nameForSlot}=useCompanyLabels();
  const [scope,setScope]=useState(lockedScope??"all");
  const [accounts,setAccounts]=useState<Account[]>([]);
  const [accountId,setAccountId]=useState("");
  const [from,setFrom]=useState("");
  const [to,setTo]=useState("");
  const [opening,setOpening]=useState("0");
  const [closing,setClosing]=useState("0");
  const [recons,setRecons]=useState<Recon[]>([]);
  const [selected,setSelected]=useState<Recon|null>(null);
  const [books,setBooks]=useState<Books|null>(null);
  const [error,setError]=useState("");
  const [manualDescription,setManualDescription]=useState("");
  const [manualReference,setManualReference]=useState("");
  const [manualDate,setManualDate]=useState("");
  const [manualDebit,setManualDebit]=useState("0");
  const [manualCredit,setManualCredit]=useState("0");
  const visibleAccounts=accounts.filter((account)=>scope==="all"||account.company.companySlot=== (scope==="slot1"?1:2));

  const load=useCallback(async()=>{
    setError("");
    try{
      const response=await fetch("/api/bank-reconciliations",{cache:"no-store"});
      if(!response.ok)throw new Error("LOAD_FAILED");
      setRecons(await response.json());
      const accountResponse=await fetch("/api/bank-accounts",{cache:"no-store"});
      if(accountResponse.status===200)setAccounts(await accountResponse.json());
    }catch{setError(ar?"تعذر تحميل التسويات البنكية.":"Could not load reconciliations.");}
  },[ar]);
  useEffect(()=>{const timer=window.setTimeout(()=>{void load();},0);return()=>window.clearTimeout(timer);},[load]);

  async function createRecon(){
    setError("");
    try{
      const account=accounts.find((item)=>item.id===accountId);
      if(!account||!from||!to)throw new Error("INVALID_INPUT");
      const response=await fetch("/api/bank-reconciliations",{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify({companyId:account.companyId,bankAccountId:accountId,statementFromDate:from,statementToDate:to,statementOpeningBalance:opening,statementClosingBalance:closing})});
      if(!response.ok){const body=await response.json() as {error?:string};throw new Error(body.error||"SERVER_ERROR");}
      await load();
    }catch(cause){setError(cause instanceof Error?cause.message:"SERVER_ERROR");}
  }

  async function openRecon(recon:Recon){
    setError("");
    try{
      const [detailResponse,booksResponse]=await Promise.all([
        fetch(`/api/bank-reconciliations/${recon.id}`,{cache:"no-store"}),
        fetch(`/api/bank-reconciliations/${recon.id}/books`,{cache:"no-store"}),
      ]);
      if(!detailResponse.ok||!booksResponse.ok)throw new Error("LOAD_FAILED");
      setSelected(await detailResponse.json());
      setBooks(await booksResponse.json());
    }catch(cause){setError(cause instanceof Error?cause.message:"SERVER_ERROR");}
  }

  async function importLines(file:File){
    if(!selected)return;
    const form=new FormData();form.set("file",file);
    const response=await fetch(`/api/bank-reconciliations/${selected.id}/lines`,{method:"POST",body:form});
    if(!response.ok){const body=await response.json() as {error?:string};throw new Error(body.error||"SERVER_ERROR");}
    setSelected(await response.json());
  }

  async function addManualLine(){
    if(!selected||!manualDate||!manualDescription)return;
    const response=await fetch(`/api/bank-reconciliations/${selected.id}/lines`,{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify({lines:[{txnDate:manualDate,description:manualDescription,referenceNo:manualReference||null,debitAmount:manualDebit,creditAmount:manualCredit}]})});
    if(!response.ok){const body=await response.json() as {error?:string};throw new Error(body.error||"SERVER_ERROR");}
    setSelected(await response.json());setManualDescription("");setManualReference("");setManualDebit("0");setManualCredit("0");
  }

  async function match(lineId:string,sourceType:string,sourceId:string){
    if(!selected)return;
    const response=await fetch(`/api/bank-reconciliations/${selected.id}/match`,{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify({lineId,sourceType,sourceId})});
    if(!response.ok){const body=await response.json() as {error?:string};throw new Error(body.error||"SERVER_ERROR");}
    await openRecon(selected);
  }

  async function unmatch(lineId:string){
    if(!selected)return;
    const response=await fetch(`/api/bank-reconciliations/${selected.id}/unmatch`,{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify({lineId})});
    if(!response.ok){const body=await response.json() as {error?:string};throw new Error(body.error||"SERVER_ERROR");}
    await openRecon(selected);
  }

  async function recordFee(lineId:string){
    if(!selected)return;
    const amount=window.prompt(t("Bank fee amount","مبلغ رسوم البنك"));
    if(!amount)return;
    const response=await fetch(`/api/bank-reconciliations/${selected.id}/fee`,{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify({lineId,amount})});
    if(!response.ok){const body=await response.json() as {error?:string};throw new Error(body.error||"SERVER_ERROR");}
    await openRecon(selected);
  }

  async function finalize(){
    if(!selected)return;
    const response=await fetch(`/api/bank-reconciliations/${selected.id}/finalize`,{method:"POST",headers:{ "content-type":"application/json" },body:"{}"});
    if(!response.ok){const body=await response.json() as {error?:string};setError(body.error||"SERVER_ERROR");return;}
    setSelected(await response.json());setError("");
  }

  async function excel(){
    const rows=(selected?.lines??[]).map((line)=>({date:line.txnDate.slice(0,10),description:line.description,reference:line.referenceNo??"",debit:line.debitAmount,credit:line.creditAmount,status:line.matchStatus}));
    await exportToXlsx({fileName:"bank-reconciliation",sheetName:"Bank Reconciliation",columns:[
      {key:"date",header:t("Date","التاريخ")},{key:"description",header:t("Description","البيان")},
      {key:"reference",header:t("Reference","المرجع")},{key:"debit",header:t("Debit","مدين")},
      {key:"credit",header:t("Credit","دائن")},{key:"status",header:t("Status","الحالة")},
    ],rows});
  }

  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">{t("Bank Reconciliation","التسوية البنكية")}</h2>
      <div role="group" aria-label={t("Company scope","نطاق الشركة")} className="flex gap-1 rounded-xl border border-border bg-surface p-1">
        {scopeOptions.map((value)=><button type="button" key={value} aria-pressed={(lockedScope??scope)===value} className={`rounded-lg px-3 py-2 text-sm ${(lockedScope??scope)===value?"bg-brand-navy text-brand-gold-highlight":"hover:border-brand-gold"}`} onClick={()=>setScope(value)}>{value==="all"?t("All","الكل"):nameForSlot(value==="slot1"?1:2)}</button>)}
      </div>
      {books&&books.suggestions.some((group)=>group.suggestions.length>0)&&<div className="rounded-xl border border-border bg-surface p-4">
        <h3 className="mb-2 font-semibold">{t("Smart matches","مطابقات مقترحة")}</h3>
        {books.suggestions.filter((group)=>group.suggestions.length>0).map((group)=><div key={group.lineId} className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          {group.suggestions.map((item)=><button type="button" key={`${item.sourceType}-${item.sourceId}`} className={buttonClass}
            onClick={()=>void match(group.lineId,item.sourceType,item.sourceId).catch((cause)=>setError(cause instanceof Error?cause.message:"SERVER_ERROR"))}>
            {t("Match","مطابقة")} — {item.description} · {item.amount}
          </button>)}
        </div>)}
      </div>}
    </div>
    {error&&<p role="alert" className="text-status-danger">{error}</p>}
    <div className="grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-6">
      <label>{t("Bank account","الحساب البنكي")}<select className={inputClass} value={accountId} onChange={(e)=>setAccountId(e.target.value)}><option value="">—</option>{visibleAccounts.map((account)=><option key={account.id} value={account.id}>{ar?account.nameAr:account.nameEn} — {account.accountNumber}</option>)}</select></label>
      <label>{t("From","من")}<input type="date" className={inputClass} value={from} onChange={(e)=>setFrom(e.target.value)}/></label>
      <label>{t("To","إلى")}<input type="date" className={inputClass} value={to} onChange={(e)=>setTo(e.target.value)}/></label>
      <label>{t("Statement opening","رصيد كشف البداية")}<input inputMode="decimal" className={inputClass} value={opening} onChange={(e)=>setOpening(e.target.value)}/></label>
      <label>{t("Statement closing","رصيد كشف النهاية")}<input inputMode="decimal" className={inputClass} value={closing} onChange={(e)=>setClosing(e.target.value)}/></label>
      <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={()=>void createRecon()}>{t("Create","إنشاء")}</button>
    </div>
    <div className="grid gap-3 md:grid-cols-2">
      {recons.map((recon)=><button type="button" key={recon.id} className={`rounded-xl border p-4 text-start ${selected?.id===recon.id?"border-brand-gold":"border-border"}`} onClick={()=>void openRecon(recon)}>
        <strong>{recon.bankAccount?.nameEn}</strong><div className="mt-2 grid grid-cols-2 gap-2 text-sm tabular-nums"><span>{recon.statementFromDate.slice(0,10)} — {recon.statementToDate.slice(0,10)}</span><span>{recon.status}</span></div>
      </button>)}
    </div>
    {selected&&<section className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[
        [t("Statement closing","رصيد كشف النهاية"),selected.statementClosingBalance],
        [t("Cleared book balance","الرصيد المسوى بالدفتر"),selected.bookClosingBalance],
        [t("Difference","الفرق"),selected.differenceAmount],
        [t("Status","الحالة"),selected.status],
      ].map(([label,value])=><article key={label} className="rounded-xl border border-border bg-surface p-4"><p className="text-sm text-muted">{label}</p><p className="mt-1 text-xl font-bold tabular-nums">{value}</p></article>)}</div>
      <div className="grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-6">
        <label>{t("Date","التاريخ")}<input type="date" className={inputClass} value={manualDate} onChange={(e)=>setManualDate(e.target.value)}/></label>
        <label>{t("Description","البيان")}<input className={inputClass} value={manualDescription} onChange={(e)=>setManualDescription(e.target.value)}/></label>
        <label>{t("Reference","المرجع")}<input className={inputClass} value={manualReference} onChange={(e)=>setManualReference(e.target.value)}/></label>
        <label>{t("Debit","مدين")}<input inputMode="decimal" className={inputClass} value={manualDebit} onChange={(e)=>setManualDebit(e.target.value)}/></label>
        <label>{t("Credit","دائن")}<input inputMode="decimal" className={inputClass} value={manualCredit} onChange={(e)=>setManualCredit(e.target.value)}/></label>
        <button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={()=>void addManualLine().catch((cause)=>setError(cause instanceof Error?cause.message:"SERVER_ERROR"))}>{t("Add line","إضافة سطر")}</button>
      </div>
      <div className="flex flex-wrap gap-2"><label className={`${buttonClass} cursor-pointer`}>{t("Import CSV / Excel","استيراد CSV / Excel")}<input className="hidden" type="file" accept=".csv,.xlsx" onChange={(e)=>{const file=e.target.files?.[0];if(file)void importLines(file).catch((cause)=>setError(cause instanceof Error?cause.message:"SERVER_ERROR"));}}/></label>
      <button type="button" className={buttonClass} onClick={()=>void excel()}>{t("Export Excel","تصدير Excel")}</button><button type="button" className={buttonClass} onClick={()=>exportToPdf()}>{t("Print","طباعة")}</button>
      {selected.status==="DRAFT"&&<button type="button" className={`${buttonClass} bg-brand-gold text-brand-navy`} onClick={()=>void finalize()}>{t("Finalize","اعتماد التسوية")}</button>}</div>
      <PrintLayout title={t("Bank Reconciliation Statement","كشف تسوية البنك")} signatures={true}>
        <PrintSummary items={[
          {label:t("Statement closing","رصيد كشف النهاية"),value:selected.statementClosingBalance},
          {label:t("Cleared book balance","الرصيد المسوى بالدفتر"),value:selected.bookClosingBalance},
          {label:t("Difference","الفرق"),value:selected.differenceAmount},
        ]}/>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr>{[t("Date","التاريخ"),t("Description","البيان"),t("Reference","المرجع"),t("Debit","مدين"),t("Credit","دائن"),t("Status","الحالة")].map((h)=><th className="border p-2" key={h}>{h}</th>)}</tr></thead>
        <tbody>{selected.lines.map((line)=><tr key={line.id}><td className="border p-2">{line.txnDate.slice(0,10)}</td><td className="border p-2">{line.description}</td><td className="border p-2">{line.referenceNo??""}</td><td className="border p-2 tabular-nums">{line.debitAmount}</td><td className="border p-2 tabular-nums">{line.creditAmount}</td><td className="border p-2">{line.matchStatus}{line.matchStatus==="MATCHED"&&<button type="button" className="ms-2 text-xs underline" onClick={()=>void unmatch(line.id).catch((cause)=>setError(cause instanceof Error?cause.message:"SERVER_ERROR"))}>{t("Unmatch","إلغاء المطابقة")}</button>}{line.matchStatus==="UNMATCHED"&&<button type="button" className="ms-2 text-xs underline" onClick={()=>void recordFee(line.id).catch((cause)=>setError(cause instanceof Error?cause.message:"SERVER_ERROR"))}>{t("Record fee","تسجيل رسوم")}</button>}</td></tr>)}</tbody></table></div>
      </PrintLayout>
    </section>}
  </section>;
}
