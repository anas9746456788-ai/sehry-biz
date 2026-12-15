"use client";

import { useCallback, useEffect, useState } from "react";
import { useLanguage, useSessionUser } from "@/components/app-shell";
import { useCompanyLabels } from "@/components/company-labels";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import Link from "next/link";
import { EmployeeActionDialog, type EmployeeAction } from "@/components/employee-action";
import type { Employee } from "@/components/employee-shared";

type Row={id:string;companyId:string;shopId:string|null;module:string;recordId:string;amount:string;summaryText:string;status:string;createdAt:string;company:{nameEn:string;nameAr:string};shop:{shopCode:string;nameEn:string;nameAr:string}|null;requestedBy:{fullName:string};actions:{id:string;actorRoleCode:string;action:string;comment:string|null;createdAt:string;actor:{fullName:string}}[]};

function displaySummary(row: Row): string {
  if (row.module !== "PARTY_PAYMENT") return row.summaryText;
  try {
    const parsed: unknown = JSON.parse(row.summaryText);
    return parsed && typeof parsed === "object" && "description" in parsed && typeof parsed.description === "string" ? parsed.description : row.summaryText;
  } catch { return row.summaryText; }
}

export function ApprovalsPage(){
  const {language}=useLanguage(),ar=language==="ar",t=(en:string,arabic:string)=>ar?arabic:en;
  const user=useSessionUser(),isAdmin=user?.role==="FULL_ACCESS_ADMIN";
  const [tab,setTab]=useState<"financial"|"staff">("financial");
  const [staff,setStaff]=useState<Employee[]>([]);
  const [staffAction,setStaffAction]=useState<{id:string;action:EmployeeAction}|null>(null);
  const {lockedScope,scopeOptions,nameForSlot}=useCompanyLabels();
  const [scope,setScope]=useState(lockedScope??"all");
  const [status,setStatus]=useState("");
  const [module,setModule]=useState("");
  const [rows,setRows]=useState<Row[]>([]);
  const [kpis,setKpis]=useState({awaitingMyAction:0,pendingAccountant:0,pendingAdmin:0,approvedMonth:0});
  const [selected,setSelected]=useState<Row|null>(null);
  const [reason,setReason]=useState("");
  const [error,setError]=useState("");

  const load=useCallback(async()=>{
    setError("");
    const params=new URLSearchParams({...(scope==="all"?{}:{scope}),...(status?{status}:{}),...(module?{module}:{})});
    const response=await fetch(`/api/approvals?${params}`,{cache:"no-store"});
    if(!response.ok){setError("LOAD_FAILED");return;}
    const data=await response.json() as {rows:Row[];kpis:typeof kpis};
    setRows(data.rows);setKpis(data.kpis);
  },[scope,status,module]);
  useEffect(()=>{const timer=window.setTimeout(()=>{void load();},0);return()=>window.clearTimeout(timer);},[load]);

  const loadStaff=useCallback(async()=>{
    if(!isAdmin)return;
    const params=new URLSearchParams({approvalStatus:"PENDING_ADMIN_APPROVAL",...(scope==="all"?{}:{scope})});
    const response=await fetch(`/api/employees?${params}`,{cache:"no-store"});
    if(!response.ok){setError("LOAD_FAILED");return;}
    setStaff(await response.json() as Employee[]);
  },[isAdmin,scope]);
  useEffect(()=>{const timer=window.setTimeout(()=>{void loadStaff();},0);return()=>window.clearTimeout(timer);},[loadStaff]);

  async function action(type:"endorse"|"approve"|"reject"){
    if(!selected)return;
    if(type==="reject"&&(!reason.trim())){setError("REJECTION_REASON_REQUIRED");return;}
    const response=await fetch(`/api/approvals/${selected.id}/${type}`,{method:"POST",headers:{ "content-type":"application/json" },body:JSON.stringify(type==="reject"?{rejectionReason:reason.trim()}:{comment:""})});
    if(!response.ok){const body=await response.json() as {error?:string,messageEn?:string,messageAr?:string};setError(ar?body.messageAr||body.error||"SERVER_ERROR":body.messageEn||body.error||"SERVER_ERROR");return;}
    setReason("");setSelected(null);window.dispatchEvent(new Event("shehry:approvals-changed"));await load();
  }
  async function excel(){
    await exportToXlsx({fileName:"approvals-audit",sheetName:"Approvals",columns:[
      {key:"company",header:t("Company","الشركة")},{key:"module",header:t("Module","القسم")},
      {key:"amount",header:t("Amount","المبلغ")},{key:"status",header:t("Status","الحالة")},
      {key:"summary",header:t("Summary","الملخص")},{key:"requester",header:t("Requester","طالب الموافقة")},
    ],rows:rows.map((row)=>({company:ar?row.company.nameAr:row.company.nameEn,module:row.module,amount:row.amount,status:row.status,summary:displaySummary(row),requester:row.requestedBy.fullName}))});
  }
  const moduleLabel=(value:string)=>({EXPENSE:t("Expense","مصروف"),PURCHASE_BILL:t("Purchase bill","فاتورة مشتريات"),PARTY_PAYMENT:t("Party payment","دفعة طرف"),CREDIT_LIMIT_OVERRIDE:t("Credit limit override","تجاوز حد الائتمان")} as Record<string,string>)[value]??value;
  return <main className="space-y-4">
    {staffAction && <EmployeeActionDialog id={staffAction.id} action={staffAction.action} initialDetails={staff.find((employee)=>employee.id===staffAction.id)} onClose={()=>setStaffAction(null)} onDone={()=>{setStaffAction(null);void loadStaff();void load();}} />}
    <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{t("Approvals","الموافقات")}</h1>
      <div role="group" aria-label={t("Company scope","نطاق الشركة")} className="flex flex-wrap gap-1 rounded-xl border border-border bg-surface p-1">{scopeOptions.map((value)=><button type="button" key={value} aria-pressed={(lockedScope??scope)===value} className={`rounded-lg px-3 py-2 text-sm ${(lockedScope??scope)===value?"bg-brand-navy text-brand-gold-highlight":"hover:border-brand-gold"}`} onClick={()=>setScope(value)}>{value==="all"?t("All","الكل"):nameForSlot(value==="slot1"?1:2)}</button>)}</div>
    </header>
    {error&&<p role="alert" className="text-status-danger">{error}</p>}
    {isAdmin && <div role="tablist" aria-label={t("Approval type", "نوع الموافقات")} className="flex gap-2 border-b border-border">
      <button type="button" role="tab" aria-selected={tab==="financial"} className={`${buttonClass} ${tab==="financial"?"border-brand-gold":""}`} onClick={()=>setTab("financial")}>{t("Financial Approvals", "الموافقات المالية")}</button>
      <button type="button" role="tab" aria-selected={tab==="staff"} className={`${buttonClass} ${tab==="staff"?"border-brand-gold":""}`} onClick={()=>setTab("staff")}>{t("Staff Approvals", "موافقات الموظفين")} ({staff.length})</button>
    </div>}
    {tab==="staff" && isAdmin ? <section role="tabpanel" className="overflow-x-auto rounded border border-border bg-surface">
      <table className="w-full text-sm"><thead><tr>{[t("Employee", "الموظف"),t("Shop", "الفرع"),t("Status", "الحالة"),t("Actions", "الإجراءات")].map((heading)=><th key={heading} className="p-3 text-start">{heading}</th>)}</tr></thead>
        <tbody>{staff.map((employee)=><tr key={employee.id} className="border-t border-border"><td className="p-3"><Link className="underline" href={`/employees/${employee.id}`}>{employee.empCode} — {ar?employee.nameAr:employee.nameEn}</Link></td>
          <td className="p-3">{employee.shop.shopCode} — {ar?employee.shop.nameAr:employee.shop.nameEn}</td><td className="p-3">{t("Pending admin approval", "بانتظار موافقة المسؤول")}</td>
          <td className="p-3"><div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} onClick={()=>setStaffAction({id:employee.id,action:"approve"})}>{t("Approve", "موافقة")}</button><button type="button" className={buttonClass} onClick={()=>setStaffAction({id:employee.id,action:"reject"})}>{t("Reject", "رفض")}</button></div></td></tr>)}</tbody></table>
      {!staff.length && <p className="p-4 text-muted">{t("No pending staff approvals.", "لا توجد طلبات موظفين بانتظار الموافقة.")}</p>}
    </section> : <>
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
      [t("Awaiting My Action","بانتظار إجراءي"),kpis.awaitingMyAction],
      [t("Pending Accountant Review","بانتظار مراجعة المحاسب"),kpis.pendingAccountant],
      [t("Pending Admin Final Approval","بانتظار الاعتماد النهائي"),kpis.pendingAdmin],
      [t("Approved This Month","اعتمدت هذا الشهر"),kpis.approvedMonth],
    ].map(([label,value])=><article key={label} className="rounded-xl border border-border bg-surface p-4"><p className="text-sm text-muted">{label}</p><p className="mt-2 text-2xl font-bold tabular-nums">{value}</p></article>)}</section>
    <div className="grid gap-3 sm:grid-cols-3"><label>{t("Status","الحالة")}<select className={inputClass} value={status} onChange={(e)=>setStatus(e.target.value)}><option value="">—</option>{["PENDING_ACCOUNTANT","PENDING_ADMIN","APPROVED","REJECTED","CANCELLED"].map((value)=><option key={value} value={value}>{value}</option>)}</select></label>
      <label>{t("Module","القسم")}<select className={inputClass} value={module} onChange={(e)=>setModule(e.target.value)}><option value="">—</option>{["EXPENSE","PURCHASE_BILL","PARTY_PAYMENT","CREDIT_LIMIT_OVERRIDE"].map((value)=><option key={value} value={value}>{moduleLabel(value)}</option>)}</select></label>
      <div className="flex items-end gap-2"><button type="button" className={buttonClass} onClick={()=>void excel()}>{t("Export Excel","تصدير Excel")}</button><button type="button" className={buttonClass} onClick={()=>exportToPdf()}>{t("Print","طباعة")}</button></div>
    </div>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]"><div className="overflow-x-auto rounded-xl border border-border"><table className="w-full text-sm"><thead><tr>{[t("Request","الطلب"),t("Company","الشركة"),t("Module","القسم"),t("Amount","المبلغ"),t("Status","الحالة")].map((h)=><th className="p-3 text-start" key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((row)=><tr key={row.id} className={`border-t border-border ${selected?.id===row.id?"bg-background":""}`}><td className="p-3">{displaySummary(row)}</td><td className="p-3">{ar?row.company.nameAr:row.company.nameEn}</td><td className="p-3">{moduleLabel(row.module)}</td><td className="p-3 tabular-nums">{row.amount}</td><td className="p-3"><button type="button" className={buttonClass} onClick={()=>setSelected(row)}>{row.status}</button></td></tr>)}</tbody></table></div>
    {selected&&<aside className="rounded-xl border border-border bg-surface p-4"><h2 className="font-bold">{displaySummary(selected)}</h2><p className="mt-2 text-sm tabular-nums">{t("Amount","المبلغ")}: {selected.amount} SAR</p>
      <h3 className="mt-4 font-semibold">{t("Timeline","سجل الإجراءات")}</h3><ol className="mt-2 space-y-2">{selected.actions.map((action)=><li key={action.id} className="border-s-2 border-brand-gold ps-3 text-sm"><strong>{action.action}</strong><div className="text-muted">{action.actor.fullName}</div>{action.comment&&<p>{action.comment}</p>}</li>)}</ol>
      {selected.status==="PENDING_ACCOUNTANT"&&user?.role==="ACCOUNTANT"&&<button type="button" className={`${buttonClass} mt-4`} onClick={()=>void action("endorse")}>{t("Endorse","اعتماد أولي")}</button>}
      {isAdmin&&(selected.status==="PENDING_ACCOUNTANT"||selected.status==="PENDING_ADMIN")&&<button type="button" className={`${buttonClass} mt-4 bg-brand-gold text-brand-navy`} onClick={()=>void action("approve")}>{t("Final Approve","اعتماد نهائي")}</button>}
      {(selected.status==="PENDING_ACCOUNTANT"||selected.status==="PENDING_ADMIN")&&<div className="mt-3 space-y-2"><label>{t("Rejection reason","سبب الرفض")}<textarea className={inputClass} maxLength={500} value={reason} onChange={(e)=>setReason(e.target.value)}/></label><button type="button" className={buttonClass} onClick={()=>void action("reject")}>{t("Reject","رفض")}</button></div>}
    </aside>}
    </div>
    <div className="print-only"><PrintLayout title={t("Approvals Audit Register","سجل تدقيق الموافقات")} signatures={true}><table><thead><tr><th>{t("Company","الشركة")}</th><th>{t("Module","القسم")}</th><th data-print-numeric="">{t("Amount","المبلغ")}</th><th>{t("Status","الحالة")}</th></tr></thead><tbody>{rows.map((row)=><tr key={row.id}><td>{ar?row.company.nameAr:row.company.nameEn}</td><td>{moduleLabel(row.module)}</td><td data-print-numeric="">{row.amount}</td><td>{row.status}</td></tr>)}</tbody></table></PrintLayout></div>
    </>}
  </main>;
}
