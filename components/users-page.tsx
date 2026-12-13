"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useLanguage } from "@/components/app-shell";
import { PrintLayout } from "@/components/print-layout";
import { PasswordInput } from "@/components/password-input";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import type { JsonSafe } from "@/lib/serialize";
import type { UserRecord } from "@/lib/users";

type User = JsonSafe<UserRecord>;
type Shop = { id: string; shopCode: string; nameEn: string; nameAr: string; company: { companySlot: number; nameEn: string; nameAr: string } };
type Company = { id: string; companySlot: number; nameEn: string; nameAr: string };
type Role = "FULL_ACCESS_ADMIN" | "ACCOUNTANT" | "SHOP_MANAGER";
type Employee = { id: string; empCode: string; nameEn: string; nameAr: string; shopId: string; shop: { shopCode: string; nameEn: string; nameAr: string } };
type Form = {
  username: string;
  fullName: string;
  password: string;
  role: Role;
  allowedCompanyId: string;
  preferredLang: "en" | "ar";
  isActive: boolean;
  shopIds: string[];
  employeeId: string;
};

const emptyForm: Form = {
  username: "", fullName: "", password: "", role: "SHOP_MANAGER", allowedCompanyId: "",
  preferredLang: "en", isActive: true, shopIds: [], employeeId: "",
};
const inputClass = "mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground outline-brand-gold";
const buttonClass = "rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium hover:border-brand-gold";

function toRole(value: string): Role {
  return value === "FULL_ACCESS_ADMIN" || value === "ACCOUNTANT" ? value : "SHOP_MANAGER";
}

function employeeForm(employee: Employee): Form {
  return { ...emptyForm, employeeId: employee.id, username: employee.empCode.toLowerCase(), fullName: employee.nameEn, shopIds: [employee.shopId] };
}

async function fetchUsers(): Promise<{ users: User[]; shops: Shop[]; employees: Employee[]; companies: Company[] }> {
  const response = await fetch("/api/users", { cache: "no-store" });
  if (!response.ok) throw new Error(`Could not load users (${response.status}).`);
  return response.json();
}

export function UsersPage({ currentUserId, initialEmployeeId }: { currentUserId: string; initialEmployeeId?: string }) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const [initialArabic] = useState(ar);
  const [users, setUsers] = useState<User[]>([]);
  const [shops, setShops] = useState<Shop[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [employeeQuery, setEmployeeQuery] = useState("");
  const [form, setForm] = useState<Form>(emptyForm);
  const [editing, setEditing] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);

  const employeeLabel = (employee: Employee) => `${employee.empCode} — ${ar ? employee.nameAr : employee.nameEn} — ${ar ? employee.shop.nameAr : employee.shop.nameEn}`;

  const load = useCallback(async () => {
    const data = await fetchUsers();
    setUsers(data.users);
    setShops(data.shops);
    setEmployees(data.employees);
    setCompanies(data.companies);
  }, []);

  useEffect(() => {
    fetchUsers().then((data) => {
      setUsers(data.users);
      setShops(data.shops);
      setEmployees(data.employees);
      setCompanies(data.companies);
      if (initialEmployeeId !== undefined) {
        const employee = data.employees.find((item) => item.id === initialEmployeeId);
        if (employee) {
          setForm(employeeForm(employee));
          setEmployeeQuery(`${employee.empCode} — ${initialArabic ? employee.nameAr : employee.nameEn} — ${initialArabic ? employee.shop.nameAr : employee.shop.nameEn}`);
        } else {
          setError("INVALID_EMPLOYEE");
        }
        setShowForm(true);
      }
    }).catch((error: unknown) => {
      console.error("Could not load users:", error);
      setError("LOAD_FAILED");
    }).finally(() => setLoading(false));
  }, [initialEmployeeId, initialArabic]);

  useEffect(() => {
    if (showForm && dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
  }, [showForm]);

  function edit(user: User) {
    setForm({
      username: user.username, fullName: user.fullName, password: "",
      role: toRole(user.role.roleCode), allowedCompanyId: user.allowedCompanyId ?? "",
      preferredLang: user.preferredLang === "ar" ? "ar" : "en",
      isActive: user.isActive, shopIds: user.shopAssignments.map((item) => item.shopId), employeeId: "",
    });
    setEditing(user.id);
    setShowForm(true);
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing && form.role === "SHOP_MANAGER" && employeeQuery.trim() && !form.employeeId) {
      setError("INVALID_EMPLOYEE");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(editing ? `/api/users/${editing}` : "/api/users", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? { ...form, employeeId: undefined } : form),
      });
      if (!response.ok) {
        const body: { error?: string } = await response.json();
        setError(body.error ?? "SERVER_ERROR");
        return;
      }
      setShowForm(false);
      setForm(emptyForm);
      setEditing(null);
      if (editing === currentUserId) {
        window.location.reload();
        return;
      }
      await load();
    } catch (error) {
      console.error("Could not save user:", error);
      setError("SERVER_ERROR");
    } finally {
      setBusy(false);
    }
  }

  const roleName = (role: string) => role === "FULL_ACCESS_ADMIN"
    ? (ar ? "مدير النظام" : "Full Access Admin")
    : role === "ACCOUNTANT" ? (ar ? "محاسب" : "Accountant")
    : (ar ? "مدير محل" : "Shop Manager");
  const companyAccessName = (id: string | null) => {
    const company = id ? companies.find((item) => item.id === id) : undefined;
    return company ? (ar ? company.nameAr : company.nameEn) : (ar ? "جميع الشركات" : "All Companies");
  };
  const statusName = (active: boolean) => active
    ? (ar ? "نشط" : "Active") : (ar ? "غير نشط" : "Inactive");

  async function downloadExcel() {
    setError("");
    try {
      await exportToXlsx({
        fileName: "users", sheetName: "Users",
        columns: [
          { key: "username", header: ar ? "اسم المستخدم" : "Username", width: 25 },
          { key: "fullName", header: ar ? "الاسم الكامل" : "Full name", width: 30 },
          { key: "role", header: ar ? "الدور" : "Role", width: 20 },
          { key: "status", header: ar ? "الحالة" : "Status", width: 15 },
        ],
        rows: users.map((user) => ({
          username: user.username, fullName: user.fullName,
          role: roleName(user.role.roleCode), status: statusName(user.isActive),
        })),
      });
    } catch (error) {
      console.error("Could not export users:", error);
      setError("EXPORT_FAILED");
    }
  }

  function print() {
    try {
      exportToPdf();
    } catch (error) {
      console.error("Could not print users:", error);
      setError("EXPORT_FAILED");
    }
  }

  const errorMessage: Record<string, [string, string]> = {
    DUPLICATE_USERNAME: ["Username already exists.", "اسم المستخدم موجود بالفعل."],
    INVALID_INPUT: ["Check the fields. Passwords must be at least 8 characters and at most 72 UTF-8 bytes.", "تحقق من الحقول. يجب أن تتكون كلمة المرور من 8 أحرف على الأقل و72 بايت كحد أقصى."],
    INVALID_SHOPS: ["The selected shops are invalid.", "الفروع المحددة غير صالحة."],
    INVALID_EMPLOYEE: ["Select an active employee.", "اختر موظفاً نشطاً."],
    INVALID_COMPANY: ["Select a valid company.", "اختر شركة صالحة."],
    CANNOT_DISABLE_SELF: ["You cannot deactivate or demote your own account.", "لا يمكنك تعطيل حسابك أو تغيير دورك."],
    CONCURRENT_UPDATE: ["Another update occurred. Reload and try again.", "حدث تحديث آخر. أعد التحميل وحاول مجددًا."],
    LOAD_FAILED: ["Could not load users.", "تعذر تحميل المستخدمين."],
    EXPORT_FAILED: ["Could not export users.", "تعذر تصدير المستخدمين."],
    SERVER_ERROR: ["The request failed. Please try again.", "فشل الطلب. حاول مرة أخرى."],
  };
  const message = errorMessage[error] ?? errorMessage.SERVER_ERROR;

  return (
    <section>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{ar ? "إدارة المستخدمين" : "User management"}</h1>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={print} disabled={loading}>{ar ? "طباعة / PDF" : "Print / PDF"}</button>
          <button type="button" className={buttonClass} onClick={downloadExcel} disabled={loading}>{ar ? "تصدير Excel" : "Export Excel"}</button>
          <button type="button" disabled={loading} className="rounded-lg bg-brand-gold px-3 py-2 text-sm font-semibold text-brand-navy disabled:opacity-60"
            onClick={() => { setEditing(null); setForm(emptyForm); setEmployeeQuery(""); setError(""); setShowForm(true); }}>
            {ar ? "إضافة مستخدم" : "Add user"}
          </button>
        </div>
      </div>
      {error && !showForm && <p role="alert" className="mb-4 text-status-danger">{message[ar ? 1 : 0]}</p>}
      {showForm && (
        <dialog ref={dialogRef} aria-labelledby="user-form-title" onCancel={(event) => { event.preventDefault(); if (!busy) setShowForm(false); }}
          className="m-auto max-h-[90vh] w-[min(94vw,48rem)] overflow-y-auto rounded-xl border border-brand-gold bg-surface p-5 text-foreground backdrop:bg-black/70">
        <form onSubmit={submit} className="space-y-4">
          <h2 id="user-form-title" className="text-lg font-semibold">{editing ? (ar ? "تعديل المستخدم" : "Edit user") : (ar ? "مستخدم جديد" : "New user")}</h2>
          {error && <p role="alert" className="text-status-danger">{message[ar ? 1 : 0]}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium">{ar ? "الدور" : "Role"}
              <select className={inputClass} value={form.role} disabled={editing === currentUserId}
                onChange={(event) => { setEmployeeQuery(""); setForm({ ...form, role: toRole(event.target.value), allowedCompanyId: "", shopIds: [], employeeId: "" }); }}>
                <option value="SHOP_MANAGER">{ar ? "مدير محل" : "Shop Manager"}</option>
                <option value="ACCOUNTANT">{ar ? "محاسب" : "Accountant"}</option>
                <option value="FULL_ACCESS_ADMIN">{ar ? "مدير النظام" : "Full Access Admin"}</option>
              </select>
            </label>
            {form.role === "ACCOUNTANT" && <label className="text-sm font-medium">{ar ? "الوصول إلى الشركات" : "Company Access"}
              <select className={inputClass} value={form.allowedCompanyId} onChange={(event) => setForm({ ...form, allowedCompanyId: event.target.value })}>
                <option value="">{ar ? "جميع الشركات" : "All Companies"}</option>
                {companies.map((company) => <option key={company.id} value={company.id}>{ar ? company.nameAr : company.nameEn}</option>)}
              </select>
            </label>}
            {!editing && form.role === "SHOP_MANAGER" && <label className="text-sm font-medium">{ar ? "اختر الموظف / مدير المحل" : "Select Shop Manager / Employee"}
              <input list="manager-employees" className={inputClass} value={employeeQuery} autoComplete="off"
                onChange={(event) => {
                  const value = event.target.value;
                  setEmployeeQuery(value);
                  const selected = employees.find((employee) => employeeLabel(employee) === value);
                  if (selected) setForm({ ...form, employeeId: selected.id, fullName: selected.nameEn, username: selected.empCode.toLowerCase(), shopIds: [selected.shopId] });
                  else setForm({ ...form, employeeId: "", ...(form.employeeId ? { fullName: "", username: "", shopIds: [] } : {}) });
                }} />
              <datalist id="manager-employees">{employees.map((employee) => <option key={employee.id} value={employeeLabel(employee)} />)}</datalist>
            </label>}
            <label className="text-sm font-medium">{ar ? "اسم المستخدم" : "Username"}
              <input required maxLength={100} className={inputClass} value={form.username}
                onChange={(event) => setForm({ ...form, username: event.target.value })} />
            </label>
            <label className="text-sm font-medium">{ar ? "الاسم الكامل" : "Full name"}
              <input required maxLength={150} className={inputClass} value={form.fullName}
                onChange={(event) => setForm({ ...form, fullName: event.target.value })} />
            </label>
            <PasswordInput label={editing ? (ar ? "كلمة مرور جديدة (اختياري)" : "New password (optional)") : (ar ? "كلمة المرور" : "Password")}
              required={!editing} minLength={8} autoComplete="new-password" className={inputClass} value={form.password}
                onChange={(event) => setForm({ ...form, password: event.target.value })} />
            <label className="text-sm font-medium">{ar ? "اللغة المفضلة" : "Preferred language"}
              <select className={inputClass} value={form.preferredLang}
                onChange={(event) => setForm({ ...form, preferredLang: event.target.value === "ar" ? "ar" : "en" })}>
                <option value="en">English</option><option value="ar">العربية</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={form.isActive} disabled={editing === currentUserId}
                onChange={(event) => setForm({ ...form, isActive: event.target.checked })} />
              {ar ? "الحساب نشط" : "Account active"}
            </label>
          </div>
          {form.role === "SHOP_MANAGER" && <fieldset className="space-y-2 border-t border-border pt-4">
            <legend className="text-sm font-medium">{ar ? "الفروع المعينة" : "Assigned shops"}</legend>
            {shops.length === 0
              ? <p className="text-sm text-muted">{ar ? "لا توجد فروع بعد." : "No shops created yet."}</p>
              : shops.map((shop) => <label key={shop.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.shopIds.includes(shop.id)}
                  onChange={(event) => setForm({ ...form, shopIds: event.target.checked
                    ? [...form.shopIds, shop.id] : form.shopIds.filter((id) => id !== shop.id) })} />
                {shop.shopCode} — {ar ? shop.nameAr : shop.nameEn} — {ar ? shop.company.nameAr : shop.company.nameEn}
              </label>)}
          </fieldset>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="rounded-lg bg-brand-gold px-4 py-2 font-semibold text-brand-navy disabled:opacity-60">{ar ? "حفظ" : "Save"}</button>
            <button type="button" className={buttonClass} onClick={() => setShowForm(false)}>{ar ? "إلغاء" : "Cancel"}</button>
          </div>
        </form>
        </dialog>
      )}
      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        {loading ? <p className="p-4 text-muted">{ar ? "جارٍ التحميل..." : "Loading..."}</p> : (
          <table className="w-full text-start text-sm">
            <thead className="border-b border-border text-start">
              <tr>{[ar ? "اسم المستخدم" : "Username", ar ? "الاسم الكامل" : "Full name", ar ? "الدور" : "Role", ar ? "الفروع المعينة" : "Assigned shops", ar ? "الحالة" : "Status", ""].map((heading, index) =>
                <th key={index} className="p-3 text-start">{heading}</th>)}</tr>
            </thead>
            <tbody>{users.map((user) => <tr key={user.id} className="border-b border-border last:border-0">
              <td className="p-3">{user.username}</td><td className="p-3">{user.fullName}</td>
              <td className="p-3">{roleName(user.role.roleCode)}</td>
              <td className="p-3">{user.role.roleCode === "ACCOUNTANT" ? companyAccessName(user.allowedCompanyId) : user.shopAssignments.map((assignment) => shops.find((shop) => shop.id === assignment.shopId)).filter((shop): shop is Shop => Boolean(shop)).map((shop) => ar ? shop.nameAr : shop.nameEn).join("، ") || "—"}</td>
              <td className="p-3">{statusName(user.isActive)}</td>
              <td className="p-3"><button type="button" className={buttonClass} onClick={() => edit(user)}>{ar ? "تعديل" : "Edit"}</button></td>
            </tr>)}</tbody>
          </table>
        )}
      </div>
      <div className="print-only">
        <PrintLayout title={ar ? "المستخدمون" : "Users"}>
          <table className="w-full text-sm">
            <thead><tr>{[ar ? "اسم المستخدم" : "Username", ar ? "الاسم الكامل" : "Full name", ar ? "الدور" : "Role", ar ? "الحالة" : "Status"].map((heading) =>
              <th key={heading} className="border-b p-2 text-start">{heading}</th>)}</tr></thead>
            <tbody>{users.map((user) => <tr key={user.id}>
              <td className="p-2">{user.username}</td><td className="p-2">{user.fullName}</td>
              <td className="p-2">{roleName(user.role.roleCode)}</td><td className="p-2">{statusName(user.isActive)}</td>
            </tr>)}</tbody>
          </table>
        </PrintLayout>
      </div>
    </section>
  );
}
