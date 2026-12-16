"use client";

import { useCompanyLabels } from "@/components/company-labels";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass } from "@/components/company-shared";
import { PrintLayout, PrintSummary } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";

type Company = { id: string; companySlot: number; nameEn: string; nameAr: string; vatTrn: string; crNumber: string; logoUrl: string | null };
type Shop = { id: string; companyId: string; shopCode: string; nameEn: string; nameAr: string; status: string };
type Employee = { id: string; shopId: string; empCode: string; nameEn: string; nameAr: string; employmentStatus: string; approvalStatus: string };
type EmployeeName = Pick<Employee, "empCode" | "nameEn" | "nameAr">;
type Advance = { id: string; empId: string; shopId: string; companyId: string; advanceDate: string; totalAmount: string; monthlyDeduction: string; remainingBalance: string; status: string; remarks: string | null; employee: EmployeeName };
type Leave = { id: string; empId: string; shopId: string; leaveDate: string; leaveType: string; deductionAmount: string; remarks: string | null; employee: EmployeeName };
type Event = { id: string; advanceId: string; empId: string; shopId: string; companyId: string; date: string; type: "ADVANCE" | "DEDUCTION"; amount: string; runningBalance: string; companyRunningBalance: string; employee: EmployeeName };
type Data = { companies: Company[]; shops: Shop[]; employees: Employee[]; advances: Advance[]; leaves: Leave[]; statement: Event[];
  companyTotals: { companyId: string; opening: string; closing: string }[];
  totals: { opening: string; closing: string; outstanding: string; issued: string; deducted: string; paidDays: number; unpaidDays: number } };
function today() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
const dateOnly = (value: string) => value.slice(0, 10);

function AdvanceActions({ row, onSaved }: { row: Advance; onSaved: () => void }) {
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [action, setAction] = useState<"SCHEDULE" | "DEDUCT">("DEDUCT"), [date, setDate] = useState(today), [amount, setAmount] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (action === "DEDUCT" && !window.confirm(t("Record this deduction? It cannot be edited or deleted.", "تسجيل هذا الخصم؟ لا يمكن تعديله أو حذفه."))) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/staff-ledger/${row.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, amount, date }) });
      if (!response.ok) { const result = await response.json() as { error?: string }; throw new Error(result.error ?? "SERVER_ERROR"); }
      setAmount(""); onSaved();
    } catch (cause) { console.error("Could not save advance:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="mt-3 grid items-end gap-2 sm:grid-cols-4">
    <label>{t("Action", "الإجراء")}<select className={inputClass} value={action} onChange={(e) => setAction(e.target.value as "SCHEDULE" | "DEDUCT")}>
      <option value="DEDUCT">{t("Record deduction", "تسجيل خصم")}</option><option value="SCHEDULE">{t("Set monthly amount", "تحديد المبلغ الشهري")}</option></select></label>
    {action === "DEDUCT" && <label>{t("Deduction date", "تاريخ الخصم")}<input type="date" className={inputClass} required max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></label>}
    <label>{t("Amount (SAR)", "المبلغ (ر.س)")}<input className={inputClass} inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
    <button className={buttonClass} disabled={busy}>{t("Save", "حفظ")}</button>
    {error && <p role="alert" className="text-status-danger sm:col-span-4">{error === "DUPLICATE_DEDUCTION" ? t("A deduction is already recorded for this month.", "تم تسجيل خصم لهذا الشهر بالفعل.")
      : error === "UNRECONCILED_LEDGER" ? t("The advance balance needs reconciliation before recording a deduction.", "يجب تسوية رصيد السلفة قبل تسجيل الخصم.")
      : t("Could not save. Check the date, amount and balance.", "تعذر الحفظ. تحقق من التاريخ والمبلغ والرصيد.")}</p>}
  </form>;
}

export function StaffLedgerPage() {
  const { nameForSlot, lockedScope, scopeOptions } = useCompanyLabels();
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [scopeState, setScope] = useState("all"), [shopFilter, setShopFilter] = useState(""), [empFilter, setEmpFilter] = useState(""), [from, setFrom] = useState(""), [to, setTo] = useState("");
  const scope = lockedScope ?? scopeState;
  const [data, setData] = useState<Data | null>(null), [loadedKey, setLoadedKey] = useState(""), [revision, setRevision] = useState(0), [error, setError] = useState("");
  const [kind, setKind] = useState<"ADVANCE" | "LEAVE">("ADVANCE"), [shopId, setShopId] = useState(""), [empId, setEmpId] = useState(""), [date, setDate] = useState(today);
  const [amount, setAmount] = useState(""), [monthly, setMonthly] = useState("0"), [leaveType, setLeaveType] = useState("PAID"), [remarks, setRemarks] = useState(""), [busy, setBusy] = useState(false);
  const key = JSON.stringify([scope, shopFilter, empFilter, from, to, revision]);
  useEffect(() => {
    const controller = new AbortController(), query = new URLSearchParams({ scope });
    if (shopFilter) query.set("shopId", shopFilter); if (empFilter) query.set("employeeId", empFilter); if (from) query.set("from", from); if (to) query.set("to", to);
    fetch(`/api/staff-ledger?${query}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) { const result = await response.json() as { error?: string }; throw new Error(result.error ?? "SERVER_ERROR"); }
      return response.json() as Promise<Data>;
    }).then((result) => { setData(result); setLoadedKey(key); setError(""); }).catch((cause: unknown) => {
      if (!controller.signal.aborted) { console.error("Could not load leave and advances:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
    });
    return () => controller.abort();
  }, [scope, shopFilter, empFilter, from, to, revision, key]);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    const payload = { kind, shopId, empId, date, remarks, ...(kind === "ADVANCE" ? { amount, monthlyDeduction: monthly } : { leaveType, deductionAmount: leaveType === "PAID" ? "0" : amount }) };
    try {
      const response = await fetch("/api/staff-ledger", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      if (!response.ok) { const result = await response.json() as { error?: string }; throw new Error(result.error ?? "SERVER_ERROR"); }
      setAmount(""); setRemarks(""); setRevision((n) => n + 1);
    } catch (cause) { console.error("Could not save leave or advance:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
    finally { setBusy(false); }
  }
  const employeeName = (employee: EmployeeName) => `${employee.empCode} — ${ar ? employee.nameAr : employee.nameEn}`;
  const selectedEmployee = data?.employees.find((employee) => employee.id === empFilter);
  const statementTitle = `${t("Employee advance & leave statement", "كشف سلف وإجازات الموظف")}${selectedEmployee ? ` — ${employeeName(selectedEmployee)}` : ""}`;
  const shopName = (id: string) => { const shop = data?.shops.find((s) => s.id === id); return shop ? `${shop.shopCode} — ${ar ? shop.nameAr : shop.nameEn}` : id; };
  const dateColumns = [
    { key: "date", header: t("Date", "التاريخ") }, { key: "employee", header: t("Employee", "الموظف") }, { key: "shop", header: t("Shop", "الفرع") },
    { key: "type", header: t("Type", "النوع") }, { key: "amount", header: t("Amount (SAR)", "المبلغ (ر.س)") },
    { key: "balance", header: t("Balance (SAR)", "الرصيد (ر.س)") }, { key: "remarks", header: t("Remarks", "ملاحظات") },
  ];
  const rowsFor = (company?: Company) => {
    const statement = (data?.statement ?? []).filter((row) => !company || row.companyId === company.id).map((row) =>
      ({ date: dateOnly(row.date), employee: employeeName(row.employee), shop: shopName(row.shopId), type: row.type === "ADVANCE" ? t("Advance", "سلفة") : t("Deduction", "خصم"),
        amount: row.amount, balance: company ? row.companyRunningBalance : row.runningBalance,
        remarks: row.type === "ADVANCE" ? data?.advances.find((advance) => advance.id === row.advanceId)?.remarks ?? "" : "" }));
    const leaves = (data?.leaves ?? []).filter((row) => !company || data?.shops.some((shop) => shop.id === row.shopId && shop.companyId === company.id)).map((row) =>
      ({ date: dateOnly(row.leaveDate), employee: employeeName(row.employee), shop: shopName(row.shopId), type: row.leaveType === "PAID" ? t("Paid leave", "إجازة مدفوعة") : t("Unpaid leave", "إجازة غير مدفوعة"),
        amount: row.deductionAmount, balance: "", remarks: row.remarks ?? "" }));
    return [...statement, ...leaves].sort((a, b) => a.date.localeCompare(b.date));
  };
  const table = (company?: Company) => <table className="w-full text-start text-sm"><thead><tr>{dateColumns.map((column) =>
    <th key={column.key} data-print-numeric={["amount", "balance"].includes(column.key) ? "" : undefined} data-print-code={column.key === "date" ? "" : undefined} className="border-b border-border p-2 text-start">{column.header}</th>)}</tr></thead><tbody>
    {rowsFor(company).map((row, i) => <tr key={`${row.date}-${i}`}>{dateColumns.map((column) => <td key={column.key} data-print-numeric={["amount", "balance"].includes(column.key) ? "" : undefined} data-print-code={column.key === "date" ? "" : undefined} className="border-b border-border p-2">{row[column.key as keyof typeof row]}</td>)}</tr>)}
  </tbody>{company && data && <tfoot><tr>{dateColumns.map((column) => <td key={column.key} data-print-numeric={["amount", "balance"].includes(column.key) ? "" : undefined} className="border-t p-2 font-bold">{column.key === "type" ? t("Closing balance", "الرصيد الختامي") : column.key === "balance" ? data.companyTotals.find((v) => v.companyId === company.id)?.closing ?? "—" : ""}</td>)}</tr></tfoot>}</table>;
  async function excel() {
    try { await exportToXlsx({ columns: dateColumns, rows: [
      { date: from, employee: "", shop: "", type: t("Opening balance", "الرصيد الافتتاحي"), amount: "", balance: data?.totals.opening ?? "", remarks: "" },
      ...rowsFor(),
      { date: to, employee: "", shop: "", type: t("Closing balance", "الرصيد الختامي"), amount: "", balance: data?.totals.closing ?? "", remarks: "" },
    ], fileName: "leave-and-advance-statement", sheetName: "Statement" }); }
    catch (cause) { console.error("Could not export statement:", cause); setError("EXPORT_FAILED"); }
  }
  function print() { try { exportToPdf(); } catch (cause) { console.error("Could not print statement:", cause); setError("EXPORT_FAILED"); } }
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{t("Leave & advances", "الإجازات والسلف")}</h1>
      <div className="flex gap-2"><button type="button" className={buttonClass} onClick={print} disabled={!data || loadedKey !== key}>{t("Print A4", "طباعة A4")}</button>
        <button type="button" className={buttonClass} onClick={() => void excel()} disabled={!data || loadedKey !== key}>{t("Export Excel", "تصدير Excel")}</button></div></div>
    <div role="group" aria-label={t("VAT company scope", "نطاق الشركة الضريبية")} className="flex flex-wrap gap-2 rounded-xl border border-brand-gold/40 bg-brand-navy p-2">
      {scopeOptions.map((item) => <button key={item} type="button" aria-pressed={scope === item} title={item === "all" ? t("All", "الكل") : nameForSlot(item === "slot1" ? 1 : 2)}
        onClick={() => { setScope(item); setShopFilter(""); setEmpFilter(""); setShopId(""); setEmpId(""); }}
        className={`max-w-56 truncate rounded-lg px-4 py-2 font-semibold ${scope === item ? "bg-brand-gold text-brand-navy" : "text-white hover:bg-brand-navy-hover"}`}>
        {item === "all" ? t("All", "الكل") : nameForSlot(item === "slot1" ? 1 : 2)}</button>)}</div>
    {error && <p role="alert" className="text-status-danger">{error === "DUPLICATE_LEAVE" ? t("A leave entry already exists for this employee and date.", "توجد إجازة مسجلة لهذا الموظف والتاريخ.")
      : error === "UNRECONCILED_LEDGER" || error === "INVALID_LEDGER" ? t("An advance balance needs reconciliation before the statement can be shown.", "يجب تسوية رصيد سلفة قبل عرض الكشف.")
      : t("Could not complete the request. Check the details and try again.", "تعذر إكمال العملية. تحقق من البيانات وحاول مجددًا.")}</p>}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label>{t("Shop", "الفرع")}<select className={inputClass} value={shopFilter} onChange={(e) => setShopFilter(e.target.value)}><option value="">{t("All", "الكل")}</option>
        {data?.shops.map((shop) => <option key={shop.id} value={shop.id}>{shopName(shop.id)}</option>)}</select></label>
      <label>{t("Employee", "الموظف")}<select className={inputClass} value={empFilter} onChange={(e) => setEmpFilter(e.target.value)}><option value="">{t("All", "الكل")}</option>
        {data?.employees.map((employee) => <option key={employee.id} value={employee.id}>{employeeName(employee)}</option>)}</select></label>
      <label>{t("From", "من")}<input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <label>{t("To", "إلى")}<input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} /></label>
    </div>
    {data && loadedKey === key && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
      [t("Outstanding advances", "السلف المتبقية"), `${data.totals.outstanding} ${t("SAR", "ر.س")}`],
      [t("Advances in period", "السلف خلال الفترة"), `${data.totals.issued} ${t("SAR", "ر.س")}`],
      [t("Deductions in period", "الخصومات خلال الفترة"), `${data.totals.deducted} ${t("SAR", "ر.س")}`],
      [t("Leave days", "أيام الإجازة"), `${data.totals.paidDays} ${t("paid", "مدفوعة")} · ${data.totals.unpaidDays} ${t("unpaid", "غير مدفوعة")}`],
    ].map(([label, value]) => <article key={label} className="rounded-xl border border-border bg-surface p-4"><h2 className="text-muted">{label}</h2><p className="mt-2 text-xl font-bold">{value}</p></article>)}</div>}
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-border bg-surface p-4"><h2 className="text-lg font-bold">{t("New entry", "إضافة سجل")}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label>{t("Type", "النوع")}<select className={inputClass} value={kind} onChange={(e) => { setKind(e.target.value as "ADVANCE" | "LEAVE"); setAmount(""); }}>
          <option value="ADVANCE">{t("Advance", "سلفة")}</option><option value="LEAVE">{t("One-day leave", "إجازة يوم واحد")}</option></select></label>
        <label>{t("Shop", "الفرع")}<select required className={inputClass} value={shopId} onChange={(e) => { setShopId(e.target.value); setEmpId(""); }}>
          <option value="">{t("Select", "اختر")}</option>{data?.shops.filter((shop) => shop.status === "ACTIVE").map((shop) => <option key={shop.id} value={shop.id}>{shopName(shop.id)}</option>)}</select></label>
        <label>{t("Employee", "الموظف")}<select required className={inputClass} value={empId} onChange={(e) => setEmpId(e.target.value)}><option value="">{t("Select", "اختر")}</option>
          {data?.employees.filter((e) => e.shopId === shopId && e.employmentStatus === "ACTIVE" && e.approvalStatus === "APPROVED").map((e) => <option key={e.id} value={e.id}>{employeeName(e)}</option>)}</select></label>
        <label>{t("Date", "التاريخ")}<input type="date" required className={inputClass} max={kind === "ADVANCE" ? today() : undefined} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        {kind === "LEAVE" && <label>{t("Leave type", "نوع الإجازة")}<select className={inputClass} value={leaveType} onChange={(e) => { setLeaveType(e.target.value); setAmount(""); }}>
          <option value="PAID">{t("Paid", "مدفوعة")}</option><option value="UNPAID">{t("Unpaid", "غير مدفوعة")}</option></select></label>}
        {(kind === "ADVANCE" || leaveType === "UNPAID") && <label>{kind === "ADVANCE" ? t("Amount (SAR)", "المبلغ (ر.س)") : t("Deduction (SAR)", "الخصم (ر.س)")}
          <input required className={inputClass} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>}
        {kind === "ADVANCE" && <label>{t("Monthly amount (SAR)", "المبلغ الشهري (ر.س)")}<input required className={inputClass} inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></label>}
        <label>{t("Remarks", "ملاحظات")}<input className={inputClass} maxLength={2000} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
      </div><button className={buttonClass} disabled={busy || !data || loadedKey !== key}>{t("Save", "حفظ")}</button>
    </form>
    {data && loadedKey === key && <>
      <article className="rounded-xl border border-border bg-surface p-4"><h2 className="text-lg font-bold">{t("Advances", "السلف")}</h2>
        <p className="text-sm text-muted">{t("Balances carry forward until a deduction is recorded. One deduction per advance may be recorded each month.", "يُرحّل الرصيد حتى تسجيل الخصم. يمكن تسجيل خصم واحد لكل سلفة شهريًا.")}</p>
        {data.advances.map((row) => <div key={row.id} className="mt-3 rounded-lg border border-border p-3">
          <div className="flex flex-wrap justify-between gap-2"><strong>{employeeName(row.employee)} · {shopName(row.shopId)}</strong><span>{dateOnly(row.advanceDate)}</span></div>
          <p className="mt-1">{t("Advance", "السلفة")}: {row.totalAmount} · {t("Monthly amount", "المبلغ الشهري")}: {row.monthlyDeduction} · {t("Remaining", "المتبقي")}: {row.remainingBalance} {t("SAR", "ر.س")}</p>
          {row.remarks && <p className="text-sm text-muted">{row.remarks}</p>}
          {row.status === "OPEN" && <AdvanceActions row={row} onSaved={() => setRevision((n) => n + 1)} />}
        </div>)}
        {!data.advances.length && <p className="mt-2 text-muted">{t("No advances found.", "لا توجد سلف.")}</p>}
      </article>
      <article className="overflow-x-auto rounded-xl border border-border bg-surface p-4"><h2 className="text-lg font-bold">{statementTitle}</h2>
        <p className="my-2 text-sm text-muted">{t("Opening balance", "الرصيد الافتتاحي")}: {data.totals.opening} · {t("Closing balance", "الرصيد الختامي")}: {data.totals.closing} {t("SAR", "ر.س")}</p>{table()}</article>
      <div className="print-only"><PrintLayout title={statementTitle} company={data.companies.length === 1 ? data.companies[0] : undefined}
        consolidated={data.companies.length > 1} subtitle={from && to ? `${from} — ${to}` : from ? `${t("From", "من")} ${from}` : to ? `${t("To", "إلى")} ${to}` : t("All periods", "كل الفترات")}>
        {data.companies.map((company) => <section key={company.id} className="mb-8">
          {data.companies.length > 1 && <h2 className="mb-2 border-b border-brand-gold font-bold">{ar ? company.nameAr : company.nameEn}</h2>}
          <PrintSummary items={[
            { label: t("Opening balance", "الرصيد الافتتاحي"), value: `${data.companyTotals.find((v) => v.companyId === company.id)?.opening ?? "—"} ${t("SAR", "ر.س")}` },
            { label: t("Closing balance", "الرصيد الختامي"), value: `${data.companyTotals.find((v) => v.companyId === company.id)?.closing ?? "—"} ${t("SAR", "ر.س")}` }]} />
          {table(company)}</section>)}
      </PrintLayout></div>
    </>}
  </section>;
}
