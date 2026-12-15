"use client";

import { useCompanyLabels } from "@/components/company-labels";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useLanguage, useSessionUser } from "@/components/app-shell";
import { buttonClass, inputClass, responseError } from "@/components/company-shared";
import type { Company } from "@/components/company-shared";
import { employeeMessage, employeeStatus } from "@/components/employee-shared";
import type { Employee, EmployeeOptions } from "@/components/employee-shared";
import { PrintLayout } from "@/components/print-layout";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import { EmployeeActionDialog } from "@/components/employee-action";
import type { EmployeeAction } from "@/components/employee-action";
import { EmployeeProfilePrint } from "@/components/employee-profile-print";

export function EmployeesPage({ initialApproval = "", initialScope = "" }: { initialApproval?: string; initialScope?: string }) {
  const { nameForSlot, lockedScope } = useCompanyLabels();
  const isAdmin = useSessionUser()?.role === "FULL_ACCESS_ADMIN";
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [options, setOptions] = useState<EmployeeOptions | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [scopeState, setScope] = useState(initialScope);
  const scope = lockedScope ? lockedScope.slice(4) : scopeState;
  const [shop, setShop] = useState("");
  const [approval, setApproval] = useState(initialApproval);
  const [action, setAction] = useState<{ id: string; type: EmployeeAction } | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const responses = await Promise.all(["/api/employees", "/api/employees/options", "/api/companies"].map((url) =>
        fetch(url, { cache: "no-store", signal: controller.signal })));
      for (const response of responses) if (!response.ok) throw new Error(await responseError(response));
      const [records, lookups, companyList]: [Employee[], EmployeeOptions, Company[]] = await Promise.all(responses.map((response) => response.json())) as [Employee[], EmployeeOptions, Company[]];
      setEmployees(records); setOptions(lookups); setCompanies(companyList); setLoaded(true);
    }
    load().catch((cause: unknown) => {
      if (!controller.signal.aborted) { console.error("Could not load employees:", cause); setError(cause instanceof Error ? cause.message : "SERVER_ERROR"); }
    });
    return () => controller.abort();
  }, []);

  const filtered = useMemo(() => employees.filter((item) =>
    (!scope || String(item.shop.company.companySlot) === scope) &&
    (!shop || item.shopId === shop) && (!approval || item.approvalStatus === approval) &&
    (!status || item.employmentStatus === status) &&
    [item.empCode, item.nameEn, item.nameAr, item.nationalIdNo ?? "", item.phone]
      .some((value) => value.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())),
  ), [employees, scope, shop, approval, status, search]);
  const company = companies.find((item) => String(item.companySlot) === scope);
  const columns = [
    { key: "code", header: t("Code", "الرمز") }, { key: "name", header: t("Name", "الاسم") },
    { key: "shop", header: t("Shop", "الفرع") }, { key: "approval", header: t("Approval", "الموافقة") },
    { key: "status", header: t("Status", "الحالة") },
  ];
  const rows = filtered.map((item) => ({ code: item.empCode, name: ar ? item.nameAr : item.nameEn,
    shop: `${item.shop.shopCode} — ${ar ? item.shop.nameAr : item.shop.nameEn}`,
    approval: employeeStatus(item.approvalStatus, ar), status: employeeStatus(item.employmentStatus, ar) }));
  async function excel() {
    try { setError(""); await exportToXlsx({ columns, rows, sheetName: "Employees", fileName: "employees" }); }
    catch (cause) { console.error("Could not export employees:", cause); setError("SERVER_ERROR"); }
  }
  function print() {
    try { setError(""); exportToPdf(); }
    catch (cause) { console.error("Could not print employees:", cause); setError("SERVER_ERROR"); }
  }
  return <section>
    {profileId && <EmployeeProfilePrint id={profileId} onClose={() => setProfileId(null)} />}
    {action && <EmployeeActionDialog id={action.id} action={action.type} initialDetails={employees.find((employee) => employee.id === action.id)} onClose={() => setAction(null)} onDone={() => {
      setEmployees((current) => current.map((item) => item.id === action.id
        ? { ...item, approvalStatus: action.type === "approve" ? "APPROVED" : "REJECTED", employmentStatus: action.type === "approve" ? "ACTIVE" : item.employmentStatus } : item));
      setAction(null);
    }} />}
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">{t("Employees", "الموظفون")}</h1>
      <div className="flex flex-wrap gap-2">
        <button className={buttonClass} type="button" disabled={!loaded} onClick={print}>{t("Print A4", "طباعة A4")}</button>
        <button className={buttonClass} type="button" disabled={!loaded} onClick={() => void excel()}>{t("Export Excel", "تصدير Excel")}</button>
        {isAdmin && <Link className={`${buttonClass} bg-brand-gold text-brand-navy`} href="/employees/new">{t("Add employee", "إضافة موظف")}</Link>}
      </div>
    </div>
    {error && <p role="alert" className="mb-4 text-status-danger">{employeeMessage(error, ar)}</p>}
    {isAdmin && employees.some((employee) => employee.approvalStatus === "PENDING_ADMIN_APPROVAL" && (!scope || String(employee.shop.company.companySlot) === scope)) && <button type="button" className="mb-4 w-full rounded border border-brand-gold bg-surface p-3 text-start font-semibold" onClick={() => setApproval("PENDING_ADMIN_APPROVAL")}>
      {t("Pending staff approvals", "طلبات الموظفين بانتظار الموافقة")}: {employees.filter((employee) => employee.approvalStatus === "PENDING_ADMIN_APPROVAL" && (!scope || String(employee.shop.company.companySlot) === scope)).length}
    </button>}
    <div className="mb-4 grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-5">
      <label>{t("VAT company", "الشركة الضريبية")}<select className={inputClass} value={scope} onChange={(e) => setScope(e.target.value)}>
        {lockedScope ? <option value={scope}>{nameForSlot(Number(scope))}</option> : <><option value="">{t("All", "الكل")}</option><option value="1">{nameForSlot(1)}</option><option value="2">{nameForSlot(2)}</option></>}</select></label>
      <label>{t("Shop", "الفرع")}<select className={inputClass} value={shop} onChange={(e) => setShop(e.target.value)}>
        <option value="">{t("All", "الكل")}</option>{options?.shops.map((item) => <option key={item.id} value={item.id}>{item.shopCode} — {ar ? item.nameAr : item.nameEn}</option>)}</select></label>
      <label>{t("Approval", "الموافقة")}<select className={inputClass} value={approval} onChange={(e) => setApproval(e.target.value)}>
        <option value="">{t("All", "الكل")}</option><option value="PENDING_ADMIN_APPROVAL">{t("Pending", "قيد الانتظار")}</option><option value="APPROVED">{t("Approved", "معتمد")}</option><option value="REJECTED">{t("Rejected", "مرفوض")}</option></select></label>
      <label>{t("Employment status", "الحالة الوظيفية")}<select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">{t("All", "الكل")}</option>{["ACTIVE", "INACTIVE", "ON_LEAVE", "SUSPENDED", "RESIGNED", "TERMINATED"].map((item) => <option key={item} value={item}>{employeeStatus(item, ar)}</option>)}</select></label>
      <label>{t("Search", "بحث")}<input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
    </div>
    {!loaded && !error && <p>{t("Loading...", "جارٍ التحميل...")}</p>}
    {loaded && <div className="overflow-x-auto rounded-xl border border-border bg-surface"><table className="w-full text-start text-sm">
      <thead><tr>{[t("Photo", "الصورة"), ...columns.map((col) => col.header), ""].map((heading, index) => <th className="p-3 text-start" key={index}>{heading}</th>)}</tr></thead>
      <tbody>{filtered.map((item, index) => <tr key={item.id} className="border-t border-border">
        <td className="p-3">{item.photoUrl && <Image src={item.photoUrl} width={45} height={58} alt={t("Employee photo", "صورة الموظف")} unoptimized />}</td>
        {Object.values(rows[index]).map((value, i) => <td className="p-3" key={i}>{i >= 3 ? <span className="rounded border border-border px-2 py-1">{value.replaceAll("_", " ")}</span> : i === 0 ? <Link className="underline hover:text-brand-gold" href={`/employees/${item.id}`}>{value}</Link> : value}</td>)}
        <td className="p-3"><div className="flex flex-wrap gap-2"><Link className={buttonClass} href={`/employees/${item.id}`}>{t("Details", "التفاصيل")}</Link>
          <button type="button" className={`${buttonClass} print:hidden`} aria-label={`${t("Print profile", "طباعة ملف الموظف")} — ${item.empCode}`} title={t("Print profile", "طباعة ملف الموظف")} onClick={() => setProfileId(item.id)}>
            <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 9V3h12v6M6 18H4V9h16v9h-2M6 14h12v7H6zM17 11h1" /></svg>
          </button>
          {isAdmin && <Link className={buttonClass} href={`/employees/${item.id}/edit`}>{t("Edit", "تعديل")}</Link>}
          {isAdmin && item.approvalStatus === "PENDING_ADMIN_APPROVAL" && <>
            <button type="button" className={buttonClass} onClick={() => setAction({ id: item.id, type: "approve" })}>{t("Approve", "موافقة")}</button>
            <button type="button" className={buttonClass} onClick={() => setAction({ id: item.id, type: "reject" })}>{t("Reject", "رفض")}</button>
          </>}</div></td>
      </tr>)}</tbody></table>
      {!filtered.length && <p className="p-4 text-muted">{t("No employees found.", "لا يوجد موظفون.")}</p>}
    </div>}
    <div className="print-only"><PrintLayout title={t("Employee directory", "دليل الموظفين")} company={company} consolidated={!scope}>
      <p data-print-summary className="mb-4">{t("Employees", "الموظفون")}: {filtered.length}</p>
      <table className="w-full text-sm"><thead><tr>{columns.map((col) => <th key={col.key} data-print-code={col.key === "code" ? "" : undefined} className="p-2 text-start">{col.header}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.code}>{Object.values(row).map((value, i) => <td className="border-t p-2" data-print-code={i === 0 ? "" : undefined} key={i}>{value}</td>)}</tr>)}</tbody></table>
    </PrintLayout></div>
  </section>;
}
