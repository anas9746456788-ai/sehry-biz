"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import type { SessionUser } from "@/lib/auth";
import type { ManagerShop } from "@/lib/dashboard-types";

export type AppLanguage = "en" | "ar";
type AppTheme = "light" | "dark";

type LanguageContextValue = {
  language: AppLanguage;
  setLanguage: (language: AppLanguage) => void;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);
type ManagerContextValue = { shops: ManagerShop[]; selectedShop: ManagerShop | null; loading: boolean; error: boolean };
const ManagerContext = createContext<ManagerContextValue | null>(null);

export function useLanguage(): LanguageContextValue {
  const context = useContext(LanguageContext);

  if (!context) {
    throw new Error("useLanguage must be used within the Shehry_Biz app shell.");
  }

  return context;
}

export function useManagerDashboard(): ManagerContextValue {
  const context = useContext(ManagerContext);
  if (!context) throw new Error("useManagerDashboard must be used within the Shehry_Biz app shell.");
  return context;
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [language, setLanguage] = useState<AppLanguage>("en");
  const [user, setUser] = useState<SessionUser | null>(null);
  const [logoutError, setLogoutError] = useState(false);
  const [managerData, setManagerData] = useState<{ userId: string; shops: ManagerShop[]; error: boolean } | null>(null);
  const [selectedShopId, setSelectedShopId] = useState("");
  const initializedUser = useRef<string | null>(null);
  const managerId = user?.role === "SHOP_MANAGER" ? user.id : null;

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  }, [language]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) {
          initializedUser.current = null;
          setUser(null);
          return;
        }
        if (!response.ok) throw new Error(`Session request failed (${response.status}).`);
        const session: SessionUser = await response.json();
        setUser(session);
        if (initializedUser.current !== session.id) {
          initializedUser.current = session.id;
          setLanguage(session.preferredLang);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) console.error("Unable to load session:", error);
      });
    return () => controller.abort();
  }, [pathname]);

  useEffect(() => {
    if (!managerId) return;
    const controller = new AbortController();
    const userId = managerId;
    fetch("/api/dashboard/manager", { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(`Manager dashboard request failed (${response.status}).`);
      return response.json() as Promise<{ shops: ManagerShop[] }>;
    }).then(({ shops }) => {
      if (controller.signal.aborted) return;
      setManagerData({ userId, shops, error: false });
      setSelectedShopId((previous) => shops.some((shop) => shop.id === previous) ? previous : shops[0]?.id ?? "");
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        console.error("Unable to load assigned shops:", error);
        setManagerData({ userId, shops: [], error: true });
      }
    });
    return () => controller.abort();
  }, [managerId, pathname]);

  async function logout() {
    setLogoutError(false);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error(`Logout failed (${response.status}).`);
      initializedUser.current = null;
      setUser(null);
      router.replace("/login");
      router.refresh();
    } catch (error) {
      console.error("Unable to log out:", error);
      setLogoutError(true);
    }
  }

  function toggleTheme() {
    const nextTheme: AppTheme =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = nextTheme;

    try {
      window.localStorage.setItem("shehry-biz-theme", nextTheme);
    } catch (error) {
      console.error("Unable to persist the Shehry_Biz theme preference.", error);
    }
  }

  const manager = user?.role === "SHOP_MANAGER" && managerData?.userId === user.id ? managerData : null;
  const shops = manager?.shops ?? [];
  const selectedShop = shops.find((shop) => shop.id === selectedShopId) ?? shops[0] ?? null;

  return (
    <LanguageContext.Provider value={{ language, setLanguage }}>
      <ManagerContext.Provider value={{ shops, selectedShop, loading: !manager, error: manager?.error ?? false }}>
      <div className="flex min-h-screen flex-col">
        <header className="border-b border-brand-gold/40 bg-brand-navy text-white">
          <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-8">
            <Link
              href="/"
              dir="ltr"
              className="inline-flex items-center gap-2 text-lg font-bold tracking-tight text-brand-gold-highlight"
            >
              <Image src="/app-icon-192.png" alt="" width={36} height={36} className="rounded-lg" />
              Shehry_Biz
            </Link>
            {user?.role === "SHOP_MANAGER" && selectedShop && (
              shops.length > 1
                ? <label className="text-sm text-brand-gold-highlight">
                    {language === "ar" ? "الفرع المعين" : "Assigned shop"}
                    <select className="ms-2 max-w-48 rounded border border-brand-gold/40 bg-brand-navy px-2 py-1 text-white"
                      value={selectedShop.id} onChange={(event) => setSelectedShopId(event.target.value)}>
                      {shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.shopCode} — {language === "ar" ? shop.nameAr : shop.nameEn}</option>)}
                    </select>
                  </label>
                : <span className="rounded border border-brand-gold/40 px-2 py-1 text-sm text-brand-gold-highlight">
                    {selectedShop.shopCode} — {language === "ar" ? selectedShop.nameAr : selectedShop.nameEn}
                  </span>
            )}
            <div className="flex items-center gap-3">
              {user && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {user.role === "FULL_ACCESS_ADMIN" && <>
                    <span>{user.fullName}</span>
                    <span className="rounded border border-brand-gold/40 px-2 py-1 text-brand-gold-highlight">
                      {language === "ar" ? "مدير النظام" : "Admin"}
                    </span>
                  </>}
                  <button type="button" onClick={logout} className="rounded px-2 py-1 hover:bg-brand-navy-hover">
                    {language === "ar" ? "تسجيل الخروج" : "Logout"}
                  </button>
                </div>
              )}
              <nav
                aria-label={language === "ar" ? "اختيار اللغة" : "Language selection"}
                className="flex rounded-lg border border-brand-gold/40 p-1"
              >
                <button
                  type="button"
                  aria-pressed={language === "en"}
                  onClick={() => setLanguage("en")}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                    language === "en"
                      ? "bg-brand-gold text-brand-navy"
                      : "text-slate-200 hover:bg-brand-navy-hover"
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  aria-pressed={language === "ar"}
                  onClick={() => setLanguage("ar")}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                    language === "ar"
                      ? "bg-brand-gold text-brand-navy"
                      : "text-slate-200 hover:bg-brand-navy-hover"
                  }`}
                >
                  عربي
                </button>
              </nav>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={
                  language === "ar" ? "تبديل الوضع الفاتح والداكن" : "Toggle light and dark mode"
                }
                className="rounded-lg border border-brand-gold/40 p-2 text-brand-gold-highlight transition-colors hover:bg-brand-navy-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-gold-highlight"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  className="theme-icon theme-icon--moon size-5"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M20.2 15.1A8.4 8.4 0 0 1 8.9 3.8 8.5 8.5 0 1 0 20.2 15.1Z"
                  />
                </svg>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  className="theme-icon theme-icon--sun size-5"
                >
                  <circle cx="12" cy="12" r="4" />
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"
                  />
                </svg>
              </button>
            </div>
          </div>
          {logoutError && <p role="alert" className="mx-auto max-w-7xl px-4 pb-2 text-sm text-status-danger">
            {language === "ar" ? "تعذر تسجيل الخروج. حاول مرة أخرى." : "Could not log out. Please try again."}
          </p>}
        </header>
        <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col md:flex-row">
          {user?.role === "FULL_ACCESS_ADMIN" && (
            <aside className="bg-brand-navy px-4 py-4 text-white md:w-48">
              <nav aria-label={language === "ar" ? "التنقل" : "Navigation"}>
                <Link href="/users" className="block rounded border-s-2 border-brand-gold px-3 py-2 hover:bg-brand-navy-hover">
                  {language === "ar" ? "المستخدمون" : "Users"}
                </Link>
                <Link href="/companies" className="block rounded border-s-2 border-brand-gold px-3 py-2 hover:bg-brand-navy-hover">
                  {language === "ar" ? "الشركات (رقمان ضريبيان)" : "Companies (2 VAT IDs)"}
                </Link>
                <Link href="/shops" className="block rounded border-s-2 border-brand-gold px-3 py-2 hover:bg-brand-navy-hover">
                  {language === "ar" ? "الفروع" : "Shops"}
                </Link>
                <Link href="/employees" className="block rounded border-s-2 border-brand-gold px-3 py-2 hover:bg-brand-navy-hover">
                  {language === "ar" ? "الموظفون" : "Employees"}
                </Link>
                <Link href="/employees/transfers" className="block rounded border-s-2 border-brand-gold px-3 py-2 hover:bg-brand-navy-hover">
                  {language === "ar" ? "سجل النقل والحالة" : "Transfers"}
                </Link>
                <Link href="/vehicles" className="block rounded border-s-2 border-brand-gold px-3 py-2 hover:bg-brand-navy-hover">
                  {language === "ar" ? "المركبات" : "Vehicles"}
                </Link>
                <Link href="/settings/lookups" className="block rounded border-s-2 border-brand-gold px-3 py-2 hover:bg-brand-navy-hover">
                  {language === "ar" ? "الإعدادات الأساسية / القوائم" : "Master Settings / Lookups"}
                </Link>
              </nav>
            </aside>
          )}
          <main className="min-w-0 flex-1 px-4 py-8 text-foreground sm:px-8">
            {children}
          </main>
        </div>
      </div>
      </ManagerContext.Provider>
    </LanguageContext.Provider>
  );
}
