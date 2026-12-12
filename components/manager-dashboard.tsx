"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLanguage, useManagerDashboard } from "@/components/app-shell";

const actions = [
  { en: "Daily Sales", ar: "المبيعات اليومية" },
  { en: "Add Bill", ar: "إضافة فاتورة" },
  { en: "Shop Expense / Petty Cash", ar: "مصروفات المحل" },
  { en: "Add Employee (No Salary)", ar: "إضافة موظف" },
  { en: "Salary Advance", ar: "سلفة راتب" },
  { en: "Transfer / Status", ar: "نقل / حالة الموظف" },
] as const;

export function ManagerDashboard() {
  const { language } = useLanguage();
  const ar = language === "ar";
  const { selectedShop, loading, error } = useManagerDashboard();
  const [selected, setSelected] = useState<number | null>(null);
  const router = useRouter();
  return <section className="mx-auto max-w-4xl">
    <h1 className="mb-4 text-2xl font-bold">{ar ? "عمليات الفرع" : "Shop operations"}</h1>
    {loading && <p className="mb-4 text-muted">{ar ? "جارٍ تحميل الفروع..." : "Loading assigned shops..."}</p>}
    {error && <p role="alert" className="mb-4 text-status-danger">{ar ? "تعذر تحميل الفروع. أعد تحميل الصفحة." : "Could not load assigned shops. Reload the page."}</p>}
    {!loading && !error && !selectedShop && <p className="mb-4 rounded-lg border border-status-warning p-4 text-status-warning">
      {ar ? "لا يوجد فرع نشط معين لك. اطلب من المسؤول تعيين فرع." : "No active shop is assigned to you. Ask an administrator to assign a shop."}
    </p>}
    {selectedShop && <p className="mb-4 text-sm text-muted">
      {ar ? selectedShop.company.nameAr : selectedShop.company.nameEn}
    </p>}
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {actions.map((action, index) => <button key={action.en} type="button" disabled={!selectedShop || loading || error}
        aria-expanded={index === 0 || index === 1 || index === 2 || index === 3 || index === 5 ? undefined : selected === index} onClick={() => {
          if (index === 0 && selectedShop) router.push("/manager-sales");
          else if (index === 1 && selectedShop) router.push("/manager-bills");
          else if (index === 2 && selectedShop) router.push("/manager-expenses");
          else if (index === 3 && selectedShop) router.push(`/employees/new?shopId=${encodeURIComponent(selectedShop.id)}`);
          else if (index === 5 && selectedShop) router.push("/transfers");
          else setSelected(selected === index ? null : index);
        }}
        className="min-h-28 rounded-xl border border-brand-gold bg-surface p-4 text-center text-base font-semibold text-foreground hover:bg-brand-gold hover:text-brand-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-gold disabled:cursor-not-allowed disabled:opacity-50">
        {ar ? action.ar : action.en}
      </button>)}
    </div>
    {selected !== null && selectedShop && <div role="status" className="mt-4 rounded-xl border border-brand-gold bg-surface p-4">
      <p className="font-semibold">{ar ? actions[selected].ar : actions[selected].en}</p>
      <p className="mt-1 text-sm text-muted">{ar ? "غير متاح حاليًا." : "Not available yet."}</p>
    </div>}
  </section>;
}
