"use client";

import { useCompanyLabels } from "@/components/company-labels";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass, responseError } from "@/components/company-shared";
import type { Company } from "@/components/company-shared";
import type { Employee, EmployeeOptions } from "@/components/employee-shared";
import { PrintLayout } from "@/components/print-layout";
import { TransferDialog, TransferTable } from "@/components/transfer-shared";
import type { Transfer } from "@/components/transfer-shared";
import { exportToPdf, exportToXlsx } from "@/lib/exports";

export function TransfersPage({ admin }: { admin: boolean }) {
  const { nameForSlot } = useCompanyLabels();
  const { language } = useLanguage(), ar = language === "ar";
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [options, setOptions] = useState<EmployeeOptions | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [rows, setRows] = useState<Transfer[]>([]);
  const [employeeId, setEmployeeId] = useState("");
  const [shopId, setShopId] = useState("");
  const [scope, setScope] = useState("all");
  const [dialog, setDialog] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ scope });
    if (employeeId) params.set("employeeId", employeeId);
    if (shopId) params.set("shopId", shopId);
    Promise.all([fetch("/api/employees", { signal: controller.signal }), fetch("/api/employees/options", { signal: controller.signal }),
      fetch(`/api/transfers?${params}`, { signal: controller.signal }), ...(admin ? [fetch("/api/companies", { signal: controller.signal })] : [])]).then(async (responses) => {
      for (const response of responses) if (!response.ok) throw new Error(await responseError(response));
      const people: Employee[] = await responses[0].json(), choices: EmployeeOptions = await responses[1].json(), history: Transfer[] = await responses[2].json();
      const companyList: Company[] = admin ? await responses[3].json() : [];
      if (!controller.signal.aborted) { setEmployees(people); setOptions(choices); setRows(history); setCompanies(companyList); setLoaded(true); }
    }).catch((cause: unknown) => { if (!controller.signal.aborted) { console.error("Could not load transfers:", cause); setError("LOAD_FAILED"); } });
    return () => controller.abort();
  }, [scope, shopId, employeeId, revision, admin]);
  const selected = employees.find((employee) => employee.id === employeeId);
  async function excel() {
    try {
      await exportToXlsx({ fileName: "transfers", sheetName: "Transfers",
        columns: [{ key: "date", header: t("Date", "التاريخ") }, { key: "employee", header: t("Employee", "الموظف") },
          { key: "from", header: t("From", "من") }, { key: "to", header: t("To", "إلى") },
          { key: "status", header: t("Status", "الحالة") }, { key: "user", header: t("Changed by", "بواسطة") }, { key: "remarks", header: t("Remarks", "ملاحظات") }],
        rows: rows.map((row) => ({ date: row.effectiveDate.slice(0, 10), employee: row.employee?.empCode ?? "",
          from: row.fromShop?.shopCode ?? "", to: row.toShop?.shopCode ?? "", status: `${row.oldStatus ?? ""} → ${row.newStatus ?? ""}`,
          user: row.changedByName ?? "", remarks: row.remarks ?? "" })) });
    } catch (cause) { console.error("Could not export transfers:", cause); setError("EXPORT_FAILED"); }
  }
  return <section>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{t("Transfer & status history", "سجل النقل والحالة")}</h1>
      {admin && <div className="flex gap-2"><button type="button" className={buttonClass} disabled={!loaded} onClick={() => { try { exportToPdf(); } catch (cause) { console.error(cause); setError("EXPORT_FAILED"); } }}>{t("Print A4", "طباعة A4")}</button>
        <button type="button" className={buttonClass} disabled={!loaded} onClick={() => void excel()}>{t("Export Excel", "تصدير Excel")}</button></div>}</div>
    {error && <p role="alert" className="mb-4 text-status-danger">{t("Could not complete the request.", "تعذر إكمال الطلب.")}</p>}
    <div className="mb-4 grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-3">
      {admin && <label>{t("VAT company", "الشركة الضريبية")}<select className={inputClass} value={scope} onChange={(e) => setScope(e.target.value)}>
        <option value="all">{t("All", "الكل")}</option><option value="slot1">{nameForSlot(1)}</option><option value="slot2">{nameForSlot(2)}</option></select></label>}
      <label>{t("Shop", "الفرع")}<select className={inputClass} value={shopId} onChange={(e) => setShopId(e.target.value)}>
        <option value="">{t("All", "الكل")}</option>{options?.shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.shopCode} — {ar ? shop.nameAr : shop.nameEn}</option>)}</select></label>
      <label>{t("Employee", "الموظف")}<select className={inputClass} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
        <option value="">{t("All / select employee", "الكل / اختر موظفًا")}</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.empCode} — {ar ? employee.nameAr : employee.nameEn}</option>)}</select></label>
      <button type="button" className={`${buttonClass} self-end`} disabled={!selected} onClick={() => setDialog(true)}>{t("Transfer / Change status", "نقل / تغيير الحالة")}</button>
    </div>
    {dialog && selected && <TransferDialog employeeId={selected.id} currentStatus={selected.employmentStatus} onClose={() => setDialog(false)}
      onDone={() => { setDialog(false); setEmployeeId(""); setRevision((n) => n + 1); }} />}
    <div className="rounded-xl border border-border bg-surface p-4"><TransferTable rows={rows} /></div>
    {admin && <div className="print-only"><PrintLayout title={t("Transfer & status history", "سجل النقل والحالة")}
      company={companies.find((item) => item.companySlot === (scope === "slot1" ? 1 : scope === "slot2" ? 2 : 0))} consolidated={scope === "all"}><TransferTable rows={rows} /></PrintLayout></div>}
  </section>;
}
