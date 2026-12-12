"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import type { SessionUser } from "@/lib/auth";
import type { ManagerShop } from "@/lib/dashboard-types";
import { AlertBell, useAdminAlerts } from "@/components/alert-bell";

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
  const [menuOpen, setMenuOpen] = useState(false);
  const [managerData, setManagerData] = useState<{ userId: string; shops: ManagerShop[]; error: boolean } | null>(null);
  const [selectedShopId, setSelectedShopId] = useState("");
  const initializedUser = useRef<string | null>(null);
  const managerId = user?.role === "SHOP_MANAGER" ? user.id : null;
  const alerts = useAdminAlerts(user?.role === "FULL_ACCESS_ADMIN", pathname);
  const alertCount = alerts.data ? alerts.data.summary.EXPIRED + alerts.data.summary.URGENT + alerts.data.summary.UPCOMING : 0;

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
      <div className="app-shell flex h-dvh w-full flex-col overflow-hidden">
        <header className="relative z-40 h-16 w-full shrink-0 border-b border-brand-gold/40 bg-brand-navy text-white">
          <div className="flex h-full w-full items-center gap-1 px-2 sm:gap-4 sm:px-4">
            {user?.role === "FULL_ACCESS_ADMIN" && <button type="button" aria-label={language === "ar" ? "فتح قائمة التنقل" : "Toggle navigation"}
              aria-expanded={menuOpen} aria-controls="admin-navigation" onClick={() => setMenuOpen(!menuOpen)}
              className="rounded border border-brand-gold/40 p-2 text-brand-gold-highlight md:hidden">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
            </button>}
            <Link
              href="/"
              dir="ltr"
              className="inline-flex shrink-0 items-center gap-1 text-xs font-bold tracking-tight text-brand-gold-highlight sm:gap-2 sm:text-lg"
            >
              <Image src="/app-icon-192.png" alt="" width={36} height={36} className="size-6 rounded-lg sm:size-9" />
              Shehry_Biz
            </Link>
            {user?.role === "SHOP_MANAGER" && selectedShop && (
              shops.length > 1
                ? <label className="min-w-0 text-sm text-brand-gold-highlight">
                    <span className="sr-only">{language === "ar" ? "الفرع المعين" : "Assigned shop"}</span>
                    <select className="max-w-20 rounded border border-brand-gold/40 bg-brand-navy px-1 py-1 text-white sm:max-w-48"
                      value={selectedShop.id} onChange={(event) => setSelectedShopId(event.target.value)}>
                      {shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.shopCode} — {language === "ar" ? shop.nameAr : shop.nameEn}</option>)}
                    </select>
                  </label>
                : <span className="max-w-20 truncate rounded border border-brand-gold/40 px-2 py-1 text-sm text-brand-gold-highlight sm:max-w-48">
                    {selectedShop.shopCode} — {language === "ar" ? selectedShop.nameAr : selectedShop.nameEn}
                  </span>
            )}
            <div className="ms-auto flex shrink-0 items-center gap-1 sm:gap-3">
              {user?.role === "FULL_ACCESS_ADMIN" && <AlertBell data={alerts.data} error={alerts.error} ar={language === "ar"} />}
              {user && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {user.role === "FULL_ACCESS_ADMIN" && <>
                    <span className="hidden lg:inline">{user.fullName}</span>
                    <span className="hidden rounded border border-brand-gold/40 px-2 py-1 text-brand-gold-highlight lg:inline">
                      {language === "ar" ? "مدير النظام" : "Admin"}
                    </span>
                  </>}
                  <button type="button" onClick={logout} aria-label={language === "ar" ? "تسجيل الخروج" : "Logout"} className="rounded px-1 py-1 hover:bg-brand-navy-hover sm:px-2">
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-5 sm:hidden">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M10 17v2H5V5h5v2m4 10 5-5-5-5m5 5H9" />
                    </svg>
                    <span className="hidden sm:inline">{language === "ar" ? "تسجيل الخروج" : "Logout"}</span>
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
                  className={`rounded-md px-1.5 py-1.5 text-sm font-medium sm:px-3 ${
                    language === "en"
                      ? "hidden bg-brand-gold text-brand-navy sm:inline-flex"
                      : "text-slate-200 hover:bg-brand-navy-hover"
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  aria-pressed={language === "ar"}
                  onClick={() => setLanguage("ar")}
                  className={`rounded-md px-1.5 py-1.5 text-sm font-medium sm:px-3 ${
                    language === "ar"
                      ? "hidden bg-brand-gold text-brand-navy sm:inline-flex"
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
          {logoutError && <p role="alert" className="absolute end-2 top-full rounded bg-surface px-4 py-2 text-sm text-status-danger">
            {language === "ar" ? "تعذر تسجيل الخروج. حاول مرة أخرى." : "Could not log out. Please try again."}
          </p>}
        </header>
        <div className="app-shell-content relative flex min-h-0 w-full flex-1">
          {menuOpen && user?.role === "FULL_ACCESS_ADMIN" && <button type="button" aria-label={language === "ar" ? "إغلاق قائمة التنقل" : "Close navigation"}
            className="fixed inset-0 top-16 z-20 bg-black/50 md:hidden" onClick={() => setMenuOpen(false)} />}
          {user?.role === "FULL_ACCESS_ADMIN" && (
            <aside id="admin-navigation" className={`${menuOpen ? "block" : "hidden"} absolute inset-y-0 start-0 z-30 w-64 shrink-0 overflow-y-auto bg-brand-navy px-4 py-4 text-white md:relative md:block`}
              onClick={(event) => { if ((event.target as HTMLElement).closest("a")) setMenuOpen(false); }}>
              <nav aria-label={language === "ar" ? "التنقل" : "Navigation"}>
                <Link href="/" className="block rounded border-s-2 border-brand-gold px-3 py-2 hover:bg-brand-navy-hover">
                  {language === "ar" ? "لوحة المعلومات" : "Dashboard"}
                </Link>
                <Link href="/alerts" className="flex items-center justify-between rounded border-s-2 border-brand-gold px-3 py-2 hover:bg-brand-navy-hover">
                  {language === "ar" ? "تنبيهات الانتهاء" : "Expiry Alerts"}
                  {alertCount > 0 && <span className="rounded-full bg-brand-gold px-2 text-xs font-bold text-brand-navy">{alertCount}</span>}
                </Link>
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
          <main className="app-shell-main min-w-0 flex-1 overflow-y-auto px-4 py-8 text-foreground sm:px-8">
            {children}
          </main>
        </div>
      </div>
      </ManagerContext.Provider>
    </LanguageContext.Provider>
  );
}
