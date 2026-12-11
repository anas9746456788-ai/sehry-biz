"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useLanguage } from "@/components/app-shell";
import { PrintLayout } from "@/components/print-layout";
import { PasswordInput } from "@/components/password-input";
import { exportToPdf, exportToXlsx } from "@/lib/exports";
import type { JsonSafe } from "@/lib/serialize";
import type { UserRecord } from "@/lib/users";

type User = JsonSafe<UserRecord>;
type Shop = { id: string; shopCode: string; nameEn: string; nameAr: string; company: { companySlot: number; nameEn: string; nameAr: string } };
type Form = {
  username: string;
  fullName: string;
  password: string;
  role: "FULL_ACCESS_ADMIN" | "SHOP_MANAGER";
  preferredLang: "en" | "ar";
  isActive: boolean;
  shopIds: string[];
};

const emptyForm: Form = {
  username: "", fullName: "", password: "", role: "SHOP_MANAGER",
  preferredLang: "en", isActive: true, shopIds: [],
};
const inputClass = "mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground outline-brand-gold";
const buttonClass = "rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium hover:border-brand-gold";

async function fetchUsers(): Promise<{ users: User[]; shops: Shop[] }> {
  const response = await fetch("/api/users", { cache: "no-store" });
  if (!response.ok) throw new Error(`Could not load users (${response.status}).`);
  return response.json();
}

export function UsersPage({ currentUserId }: { currentUserId: string }) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const [users, setUsers] = useState<User[]>([]);
  const [shops, setShops] = useState<Shop[]>([]);
  const [form, setForm] = useState<Form>(emptyForm);
  const [editing, setEditing] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const data = await fetchUsers();
    setUsers(data.users);
    setShops(data.shops);
  }, []);

  useEffect(() => {
    fetchUsers().then((data) => {
      setUsers(data.users);
      setShops(data.shops);
    }).catch((error: unknown) => {
      console.error("Could not load users:", error);
      setError("LOAD_FAILED");
    }).finally(() => setLoading(false));
  }, []);

  function edit(user: User) {
    setForm({
      username: user.username, fullName: user.fullName, password: "",
      role: user.role.roleCode === "FULL_ACCESS_ADMIN" ? "FULL_ACCESS_ADMIN" : "SHOP_MANAGER",
      preferredLang: user.preferredLang === "ar" ? "ar" : "en",
      isActive: user.isActive, shopIds: user.shopAssignments.map((item) => item.shopId),
    });
    setEditing(user.id);
    setShowForm(true);
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch(editing ? `/api/users/${editing}` : "/api/users", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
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
    ? (ar ? "مدير النظام" : "Admin")
    : (ar ? "مدير الفرع" : "Shop Manager");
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
          <button type="button" className="rounded-lg bg-brand-gold px-3 py-2 text-sm font-semibold text-brand-navy"
            onClick={() => { setEditing(null); setForm(emptyForm); setError(""); setShowForm(true); }}>
            {ar ? "إضافة مستخدم" : "Add user"}
          </button>
        </div>
      </div>
      {error && <p role="alert" className="mb-4 text-status-danger">{message[ar ? 1 : 0]}</p>}
      {showForm && (
        <form onSubmit={submit} className="mb-6 space-y-4 rounded-xl border border-border bg-surface p-5">
          <h2 className="text-lg font-semibold">{editing ? (ar ? "تعديل المستخدم" : "Edit user") : (ar ? "مستخدم جديد" : "New user")}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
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
            <label className="text-sm font-medium">{ar ? "الدور" : "Role"}
              <select className={inputClass} value={form.role} disabled={editing === currentUserId}
                onChange={(event) => setForm({ ...form, role: event.target.value === "FULL_ACCESS_ADMIN" ? "FULL_ACCESS_ADMIN" : "SHOP_MANAGER", shopIds: [] })}>
                <option value="FULL_ACCESS_ADMIN">{ar ? "مدير النظام" : "Full Access Admin"}</option>
                <option value="SHOP_MANAGER">{ar ? "مدير الفرع" : "Shop Manager"}</option>
              </select>
            </label>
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
                {shop.shopCode} — {ar ? shop.nameAr : shop.nameEn} — VAT {shop.company.companySlot} ({ar ? shop.company.nameAr : shop.company.nameEn})
              </label>)}
          </fieldset>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="rounded-lg bg-brand-gold px-4 py-2 font-semibold text-brand-navy disabled:opacity-60">{ar ? "حفظ" : "Save"}</button>
            <button type="button" className={buttonClass} onClick={() => setShowForm(false)}>{ar ? "إلغاء" : "Cancel"}</button>
          </div>
        </form>
      )}
      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        {loading ? <p className="p-4 text-muted">{ar ? "جارٍ التحميل..." : "Loading..."}</p> : (
          <table className="w-full text-start text-sm">
            <thead className="border-b border-border text-start">
              <tr>{[ar ? "اسم المستخدم" : "Username", ar ? "الاسم الكامل" : "Full name", ar ? "الدور" : "Role", ar ? "الحالة" : "Status", ""].map((heading, index) =>
                <th key={index} className="p-3 text-start">{heading}</th>)}</tr>
            </thead>
            <tbody>{users.map((user) => <tr key={user.id} className="border-b border-border last:border-0">
              <td className="p-3">{user.username}</td><td className="p-3">{user.fullName}</td>
              <td className="p-3">{roleName(user.role.roleCode)}</td><td className="p-3">{statusName(user.isActive)}</td>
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
