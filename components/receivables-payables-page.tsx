"use client";

import { useCallback, useEffect, useState } from "react";
import { useLanguage, useSessionUser } from "@/components/app-shell";
import { useCompanyLabels, type CompanyScope } from "@/components/company-labels";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout, PrintSummary } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";

type Overview = {
  asOfDate: string; kpis: { totalAP:string; overdueAP:string; totalAR:string; overdueAR:string };
  apAging: Record<"current"|"days30"|"days60"|"days90"|"days90Plus"|"total",string>;
  arAging: Record<"current"|"days30"|"days60"|"days90"|"days90Plus"|"total",string>;
  suppliers: { id:string; nameEn:string; nameAr:string|null; openingBalance:string; isActive:boolean }[];
  customers: { id:string; companyId:string; code:string; nameEn:string; nameAr:string|null; openingBalance:string; creditLimit:string|null; isActive:boolean }[];
};

const tabs = ["overview","suppliers","customers","payments","statement"] as const;
type Tab = typeof tabs[number];

export function ReceivablesPayablesPage() {
  const { language } = useLanguage(), ar = language === "ar", t = (en:string, arabic:string) => ar ? arabic : en;
  const user = useSessionUser();
  const { lockedScope, scopeOptions, nameForSlot } = useCompanyLabels();
  const [scope, setScope] = useState<CompanyScope>(lockedScope ?? "all");
  const [tab, setTab] = useState<Tab>("overview");
  const [asOf, setAsOf] = useState(new Date().toISOString().slice(0,10));
  const [data, setData] = useState<Overview|null>(null);
  const [payments, setPayments] = useState<Record<string,unknown>[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const overviewScope = lockedScope ?? scope;
      const [a,b] = await Promise.all([
        fetch(`/api/receivables-payables?scope=${overviewScope}&asOf=${asOf}`, { cache:"no-store" }),
        fetch("/api/party-payments", { cache:"no-store" }),
      ]);
      if ([a,b].some((response) => !response.ok)) throw new Error("LOAD_FAILED");
      setData(await a.json());
      setPayments(await b.json() as Record<string,unknown>[]);
    } catch { setError(ar ? "تعذر تحميل دفتر الحسابات." : "Could not load the ledger."); }
  }, [scope, asOf, lockedScope, ar]);

  useEffect(() => {
    if (user?.role === "SHOP_MANAGER") return;
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load, user?.role]);

  async function exportExcel(name: string, rows: Record<string, unknown>[]) {
    await exportToXlsx({
      fileName: name,
      sheetName: name,
      columns: Object.keys(rows[0] ?? {}).slice(0,12).map((key) => ({ key, header: key, width:18 })),
      rows: rows as Record<string,string|number|boolean|Date|null>[],
    });
  }

  const tabLabels: Record<Tab,string> = {
    overview:t("Overview & Aging","نظرة عامة وتقادم الديون"),
    suppliers:t("Suppliers (A/P)","الموردون (دائنة)"),
    customers:t("Credit Customers (A/R)","عملاء الائتمان (مدينة)"),
    payments:t("Payments","المدفوعات"),
    statement:t("Statement of Account","كشف حساب"),
  };

  return <main className="mx-auto max-w-[1500px] p-3 sm:p-6">
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-bold">{t("Payables & Receivables","الذمم الدائنة والمدينة")}</h1></div>
      <div role="group" aria-label={t("Company scope","نطاق الشركة")} className="flex max-w-full flex-wrap gap-1 rounded-xl border border-border bg-surface p-1">
        {scopeOptions.map((value) => <button type="button" key={value} aria-pressed={(lockedScope ?? scope)===value}
          className={`rounded-lg px-3 py-2 text-sm ${ (lockedScope ?? scope)===value ? "bg-brand-navy text-brand-gold-highlight" : "hover:border-brand-gold" }`}
          onClick={() => setScope(value)}>{value==="all" ? t("All","الكل") : nameForSlot(value==="slot1"?1:2)}</button>)}
      </div>
    </header>

    {data && <section className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[
        [t("Total Accounts Payable","إجمالي الذمم الدائنة"),data.kpis.totalAP],
        [t("Overdue Payables","الذمم الدائنة المتأخرة"),data.kpis.overdueAP],
        [t("Total Accounts Receivable","إجمالي الذمم المدينة"),data.kpis.totalAR],
        [t("Overdue Receivables","الذمم المدينة المتأخرة"),data.kpis.overdueAR],
      ].map(([label,value]) => <article key={label} className="rounded-xl border border-border bg-surface p-4">
        <p className="text-sm text-muted">{label}</p><p className="mt-2 text-2xl font-bold tabular-nums">{value} SAR</p>
      </article>)}
    </section>}

    <nav className="mb-4 flex flex-wrap gap-2 rounded-xl border border-border bg-surface p-2" aria-label={t("Ledger tabs","تبويبات دفتر الحسابات")}>
      {tabs.map((item) => <button type="button" key={item} className={`${buttonClass} ${tab===item ? "border-brand-gold bg-brand-gold/10" : ""}`} aria-pressed={tab===item} onClick={() => setTab(item)}>{tabLabels[item]}</button>)}
    </nav>
    {error && <p role="alert" className="mb-3 text-status-danger">{error}</p>}

    {tab==="overview" && data && <section className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label>{t("As Of","حتى تاريخ")}<input type="date" className={inputClass} value={asOf} onChange={(event)=>setAsOf(event.target.value)} /></label>
        <button type="button" className={buttonClass} onClick={()=>void load()}>{t("Refresh","تحديث")}</button>
        <button type="button" className={buttonClass} onClick={()=>exportExcel("AP-aging",[data.apAging])}>{t("Export Excel","تصدير Excel")}</button>
        <button type="button" className={buttonClass} onClick={()=>exportToPdf()}>{t("Print","طباعة")}</button>
      </div>
      <PrintLayout title={t("A/P & A/R Aging","تقادم الذمم الدائنة والمدينة")} subtitle={`${t("As of","حتى")} ${data.asOfDate || asOf}`} signatures={true}>
        <PrintSummary items={[
          {label:t("A/P","ذمم دائنة"),value:data.kpis.totalAP},
          {label:t("A/R","ذمم مدينة"),value:data.kpis.totalAR},
        ]}/>
        {(["apAging","arAging"] as const).map((key) => <div key={key} className="mt-4">
          <h2 className="mb-2 font-bold">{key==="apAging"?t("A/P Aging","تقادم الذمم الدائنة"):t("A/R Aging","تقادم الذمم المدينة")}</h2>
          <div className="overflow-x-auto rounded border border-border">
            <table className="w-full min-w-[560px] text-sm"><thead><tr>{[t("Current","حالي"),"1–30","31–60","61–90","90+",t("Total","الإجمالي")].map((h)=><th className="border p-2" key={h}>{h}</th>)}</tr></thead>
              <tbody><tr>{[data[key].current,data[key].days30,data[key].days60,data[key].days90,data[key].days90Plus,data[key].total].map((v, index)=><td className="border p-2 tabular-nums" key={index}>{v}</td>)}</tr></tbody></table>
          </div>
        </div>)}
      </PrintLayout>
    </section>}

    {tab==="suppliers" && data && <section>
      <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full text-sm"><thead><tr>{[t("Supplier","المورد"),t("Opening Balance","الرصيد الافتتاحي"),t("Status","الحالة")].map(h=><th className="p-3 text-start" key={h}>{h}</th>)}</tr></thead>
      <tbody>{data.suppliers.map((supplier)=><tr className="border-t border-border" key={supplier.id}><td className="p-3">{ar?supplier.nameAr||supplier.nameEn:supplier.nameEn}</td><td className="p-3 tabular-nums">{supplier.openingBalance}</td><td className="p-3">{supplier.isActive?t("Active","نشط"):t("Inactive","غير نشط")}</td></tr>)}</tbody></table></div>
    </section>}

    {tab==="customers" && data && <section>
      <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full text-sm"><thead><tr>{[t("Code","الرمز"),t("Customer","العميل"),t("Credit Limit","حد الائتمان"),t("Open Balance","الرصيد المفتوح")].map(h=><th className="p-3 text-start" key={h}>{h}</th>)}</tr></thead>
      <tbody>{data.customers.map((customer)=><tr className="border-t border-border" key={customer.id}><td className="p-3">{customer.code}</td><td className="p-3">{ar?customer.nameAr||customer.nameEn:customer.nameEn}</td><td className="p-3 tabular-nums">{customer.creditLimit??"—"}</td><td className="p-3 tabular-nums">{customer.openingBalance}</td></tr>)}</tbody></table></div>
    </section>}

    {tab==="payments" && <section>
      <div className="mb-3 flex gap-2"><button type="button" className={buttonClass} onClick={()=>exportExcel("payments",payments)}>{t("Export Excel","تصدير Excel")}</button><button type="button" className={buttonClass} onClick={()=>exportToPdf()}>{t("Print","طباعة")}</button></div>
      <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full text-sm"><thead><tr>{[t("Date","التاريخ"),t("Direction","الاتجاه"),t("Amount","المبلغ"),t("Method","طريقة الدفع"),t("Reference","المرجع")].map(h=><th className="p-3 text-start" key={h}>{h}</th>)}</tr></thead>
      <tbody>{payments.map((payment)=><tr className="border-t border-border" key={String(payment.id)}><td className="p-3">{String(payment.paymentDate).slice(0,10)}</td><td className="p-3">{String(payment.direction)}</td><td className="p-3 tabular-nums">{String(payment.amount)}</td><td className="p-3">{String(payment.paymentMethod)}</td><td className="p-3">{String(payment.referenceNo??"")}</td></tr>)}</tbody></table></div>
      <div className="print-only"><PrintLayout title={t("Payments", "المدفوعات")}>
        <table><thead><tr>{[t("Date","التاريخ"),t("Direction","الاتجاه"),t("Amount","المبلغ"),t("Method","طريقة الدفع"),t("Reference","المرجع")].map((heading)=><th key={heading}>{heading}</th>)}</tr></thead>
          <tbody>{payments.map((payment)=><tr key={String(payment.id)}><td>{String(payment.paymentDate).slice(0,10)}</td><td>{String(payment.direction)}</td><td data-print-numeric>{String(payment.amount)}</td><td>{String(payment.paymentMethod)}</td><td>{String(payment.referenceNo??"")}</td></tr>)}</tbody></table>
      </PrintLayout></div>
    </section>}

    {tab==="statement" && <StatementOfAccount />}
  </main>;
}

function StatementOfAccount() {
  const { language } = useLanguage(), ar=language==="ar", t=(en:string,arabic:string)=>ar?arabic:en;
  const [party,setParty]=useState<"supplier"|"customer">("customer");
  const [partyId,setPartyId]=useState("");
  const [companyId,setCompanyId]=useState("");
  const [from,setFrom]=useState(""); const [to,setTo]=useState("");
  const [rows,setRows]=useState<{date:string;reference:string;description:string;debit:string;credit:string;runningBalance:string}[]>([]);
  const [opening,setOpening]=useState("0.00"),[closing,setClosing]=useState("0.00");
  async function load() {
    if (!partyId || !companyId || !from || !to) return;
    const params=new URLSearchParams({party,partyId,companyId,from,to});
    const response=await fetch(`/api/statement-of-account?${params}`,{cache:"no-store"});
    if (!response.ok) return;
    const data=await response.json() as {openingBalance:string;closingBalance:string;rows:{date:Date;reference:string;description:string;debit:unknown;credit:unknown;runningBalance:unknown}[]};
    setOpening(data.openingBalance); setClosing(data.closingBalance);
    setRows(data.rows.map((row)=>({date:String(row.date).slice(0,10),reference:row.reference,description:row.description,debit:String(row.debit),credit:String(row.credit),runningBalance:String(row.runningBalance)})));
  }
  return <section>
    <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <label>{t("Party","الطرف")}<select className={inputClass} value={party} onChange={(e)=>setParty(e.target.value as "supplier"|"customer")}><option value="supplier">{t("Supplier","مورد")}</option><option value="customer">{t("Credit customer","عميل ائتمان")}</option></select></label>
      <label>{t("Party ID","رقم الطرف")}<input className={inputClass} inputMode="numeric" value={partyId} onChange={(e)=>setPartyId(e.target.value)} /></label>
      <label>{t("Company ID","رقم الشركة")}<input className={inputClass} inputMode="numeric" value={companyId} onChange={(e)=>setCompanyId(e.target.value)} /></label>
      <label>{t("From","من")}<input type="date" className={inputClass} value={from} onChange={(e)=>setFrom(e.target.value)} /></label>
      <label>{t("To","إلى")}<input type="date" className={inputClass} value={to} onChange={(e)=>setTo(e.target.value)} /></label>
    </div>
    <div className="mb-3 flex gap-2"><button type="button" className={buttonClass} onClick={()=>void load()}>{t("Generate","إنشاء")}</button><button type="button" className={buttonClass} onClick={()=>exportToPdf()}>{t("Print","طباعة")}</button></div>
    <PrintLayout title={t("Statement of Account","كشف حساب")} subtitle={`${from} — ${to}`} signatures={true}>
      <PrintSummary items={[{label:t("Opening Balance","الرصيد الافتتاحي"),value:opening},{label:t("Closing Balance","الرصيد الختامي"),value:closing}]}/>
      <div className="overflow-x-auto rounded border border-border">
        <table className="w-full min-w-[720px] text-sm"><thead><tr>{[t("Date","التاريخ"),t("Reference","المرجع"),t("Description","البيان"),t("Debit","مدين"),t("Credit","دائن"),t("Running Balance","الرصيد الجاري")].map(h=><th className="border p-2" key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((row,index)=><tr key={index}><td className="border p-2">{row.date}</td><td className="border p-2">{row.reference}</td><td className="border p-2">{row.description}</td><td className="border p-2 tabular-nums">{row.debit}</td><td className="border p-2 tabular-nums">{row.credit}</td><td className="border p-2 tabular-nums">{row.runningBalance}</td></tr>)}</tbody></table>
      </div>
    </PrintLayout>
  </section>;
}
