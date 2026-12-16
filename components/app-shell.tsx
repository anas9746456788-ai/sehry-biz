"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import type { SessionUser } from "@/lib/auth";
import type { ManagerShop } from "@/lib/dashboard-types";
import { isPageAllowed } from "@/lib/route-access";
import { AlertBell, AlertIndicator, actionableAlertCount, useAdminAlerts } from "@/components/alert-bell";
import { CompanyLabelsProvider, useCompanyLabels } from "@/components/company-labels";
import { PrintOptionsDialog } from "@/components/print-options-dialog";

export type AppLanguage = "en" | "ar";
type AppTheme = "light" | "dark";

type LanguageContextValue = {
  language: AppLanguage;
  setLanguage: (language: AppLanguage) => void;
};

type NavItem = {
  href: string;
  en: string;
  ar: string;
  icon: string;
};

type NavGroup = {
  id: string;
  en: string;
  ar: string;
  items: readonly NavItem[];
};

const LANGUAGE_STORAGE_KEY = "shehry-biz-lang";

function readStoredLanguage(): AppLanguage | null {
  try {
    const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (stored === "en" || stored === "ar") return stored;
    const match = document.cookie.match(/(?:^|;\s*)shehry-biz-lang=(en|ar)(?:;|$)/);
    if (match && (match[1] === "en" || match[1] === "ar")) return match[1];
  } catch {
    // Storage access can be blocked in restricted browser contexts.
  }
  return null;
}

function writeStoredLanguage(language: AppLanguage): void {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
    document.cookie = `${LANGUAGE_STORAGE_KEY}=${language}; path=/; max-age=31536000; SameSite=Lax`;
  } catch (error) {
    console.error("Unable to persist the Shehry_Biz language preference.", error);
  }
}

const LanguageContext = createContext<LanguageContextValue | null>(null);
type ManagerContextValue = { shops: ManagerShop[]; selectedShop: ManagerShop | null; loading: boolean; error: boolean };
const ManagerContext = createContext<ManagerContextValue | null>(null);
const SessionUserContext = createContext<SessionUser | null>(null);

/** Current signed-in user (null while loading); used to hide controls the role cannot use. */
export function useSessionUser(): SessionUser | null {
  return useContext(SessionUserContext);
}

const navigationGroups: readonly NavGroup[] = [
  {
    id: "overview",
    en: "Overview",
    ar: "الرئيسية",
    items: [
      { href: "/", en: "Dashboard", ar: "لوحة التحكم", icon: "M3 12l9-8 9 8 M5 10v10h14V10 M9 20v-6h6v6" },
      { href: "/alerts", en: "Alerts", ar: "التنبيهات", icon: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 20h4" },
      { href: "/approvals", en: "Approvals", ar: "الموافقات", icon: "M9 12l2 2 4-5 M5 3h14v18H5z" },
    ],
  },
  {
    id: "operations",
    en: "Daily Operations",
    ar: "العمليات اليومية",
    items: [
      { href: "/sales", en: "Sales", ar: "المبيعات", icon: "M4 4h16v16H4z M7 8h10 M7 12h3 M14 12h3 M7 16h3 M14 16h3" },
      { href: "/bills", en: "Purchase Bills", ar: "فواتير المشتريات", icon: "M5 3h14v18l-3-2-4 2-4-2-3 2z M8 8h8 M8 12h8 M8 16h5" },
      { href: "/expenses", en: "Expenses", ar: "المصروفات", icon: "M4 5h16v15H4z M4 9h16 M8 14h4 M8 17h7" },
      { href: "/cash-control", en: "Cash Control", ar: "الرقابة النقدية", icon: "M3 21h18 M5 21V10 M19 21V10 M9 21V10 M15 21V10 M12 3l9 5H3z" },
      { href: "/settlements", en: "Settlements", ar: "التسويات", icon: "M4 5h16v14H4z M4 9h16 M7 14h4 M15 12l3 3-3 3" },
      { href: "/manager-advances", en: "Manager Advances", ar: "سلف الفروع", icon: "M12 2v20 M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" },
      { href: "/transfers", en: "Transfers", ar: "التحويلات", icon: "M7 7h12 M15 3l4 4-4 4 M17 17H5 M9 13l-4 4 4 4" },
    ],
  },
  {
    id: "finance",
    en: "Finance & Accounting",
    ar: "المالية والمحاسبة",
    items: [
      { href: "/receivables-payables", en: "Receivables & Payables", ar: "الذمم المدينة والدائنة", icon: "M4 4h16v16H4z M8 8h8 M8 12h8 M8 16h5" },
      { href: "/accounting", en: "Accounting", ar: "المحاسبة", icon: "M5 3h14v18H5z M8 7h8 M8 11h2 M14 11h2 M8 15h2 M14 15h2 M8 18h8" },
      { href: "/reports", en: "Reports", ar: "التقارير", icon: "M4 19V5m0 14h16 M8 16v-5m4 5V8m4 8V4" },
      { href: "/suppliers", en: "Suppliers", ar: "الموردون", icon: "M3 5h11v11H3z M14 9h4l3 3v4h-7z M6 16a2 2 0 1 0 4 0 M16 16a2 2 0 1 0 4 0" },
      { href: "/partners", en: "Partners", ar: "الشركاء", icon: "M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M2 21v-2a6 6 0 0 1 12 0v2 M16 4a4 4 0 0 1 0 7 M16 15a5 5 0 0 1 6 5v1" },
    ],
  },
  {
    id: "hr-fleet",
    en: "HR & Fleet",
    ar: "الموظفون والمركبات",
    items: [
      { href: "/employees", en: "Employees", ar: "الموظفون", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2" },
      { href: "/employees/transfers", en: "Employee Transfers", ar: "نقل الموظفين", icon: "M4 8h15 M15 4l4 4-4 4 M20 16H5 M9 12l-4 4 4 4" },
      { href: "/employee-id-cards", en: "Employee ID Cards", ar: "بطاقات الموظفين", icon: "M4 3h16v18H4z M8 8a2 2 0 1 0 4 0 2 2 0 0 0-4 0 M7 14c0-2 1-3 3-3s3 1 3 3 M15 8h2 M15 12h2 M7 17h10" },
      { href: "/employee-labels", en: "Employee Labels", ar: "ملصقات الموظفين", icon: "M4 4h16v16H4z M4 9h16 M4 15h16 M9 4v16 M15 4v16" },
      { href: "/staff-ledger", en: "Staff Ledger", ar: "الإجازات والسلف", icon: "M4 4h16v16H4z M4 8h16 M8 2v4 M16 2v4 M8 12h3 M8 16h8" },
      { href: "/payroll", en: "Payroll", ar: "الرواتب", icon: "M4 4h16v16H4z M8 8h8 M8 12h8 M8 16h4" },
      { href: "/vehicles", en: "Vehicles", ar: "المركبات", icon: "M3 16v-5l2-5h12l4 5v5 M3 16h18 M6 16v3 M18 16v3 M4 11h16 M7 14h1 M16 14h1" },
    ],
  },
  {
    id: "organization",
    en: "Organization & Settings",
    ar: "المنشأة والإعدادات",
    items: [
      { href: "/companies", en: "Companies", ar: "الشركات", icon: "M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16 M16 11h4v10 M8 7h4 M8 11h4 M8 15h4 M2 21h20" },
      { href: "/shops", en: "Shops", ar: "الفروع", icon: "M3 10h18l-2-6H5z M5 10v10h14V10 M9 20v-6h6v6" },
      { href: "/users", en: "Users", ar: "المستخدمون", icon: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M19 8v6 M16 11h6" },
      { href: "/settings/lookups", en: "Lookups & Settings", ar: "القوائم والإعدادات", icon: "M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M8 15v6" },
    ],
  },
];

function isNavItemActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  if (href === "/employees") {
    return pathname === "/employees" || (pathname.startsWith("/employees/") && !pathname.startsWith("/employees/transfers"));
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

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

function CompanyLabelsError({ language }: { language: AppLanguage }) {
  const { failed } = useCompanyLabels();
  return failed ? <p role="alert" className="px-4 pt-3 text-status-danger print:hidden">{language === "ar" ? "تعذر تحميل أسماء الشركات. أعد تحميل الصفحة." : "Could not load company names. Reload the page."}</p> : null;
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [language, setLanguageState] = useState<AppLanguage>("en");
  const [user, setUser] = useState<SessionUser | null>(null);
  const [logoutError, setLogoutError] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sidebarHover, setSidebarHover] = useState(false);
  const [sidebarFocus, setSidebarFocus] = useState(false);
  const [toggledGroups, setToggledGroups] = useState<Record<string, boolean>>({});
  const [approvalCount, setApprovalCount] = useState(0);
  const [managerData, setManagerData] = useState<{ userId: string; shops: ManagerShop[]; error: boolean } | null>(null);
  const [selectedShopId, setSelectedShopId] = useState("");
  const initializedUser = useRef<string | null>(null);
  const managerId = user?.role === "SHOP_MANAGER" ? user.id : null;
  const isAdmin = user?.role === "FULL_ACCESS_ADMIN";
  const finance = isAdmin || user?.role === "ACCOUNTANT";
  const navGroups = navigationGroups
    .map((group) => ({
      ...group,
      items: user ? group.items.filter((item) => isPageAllowed(user.role, item.href)) : [],
    }))
    .filter((group) => group.items.length > 0);
  const activeGroupId = navGroups.find((group) => group.items.some((item) => isNavItemActive(pathname, item.href)))?.id ?? "overview";
  const alerts = useAdminAlerts(finance, pathname);
  const alertCount = actionableAlertCount(alerts.data);
  const sidebarExpanded = sidebarHover || sidebarFocus;

  function setLanguage(next: AppLanguage) {
    setLanguageState(next);
    writeStoredLanguage(next);
    document.documentElement.lang = next;
    document.documentElement.dir = next === "ar" ? "rtl" : "ltr";
  }

  function isGroupOpen(groupId: string): boolean {
    if (groupId === activeGroupId) {
      return toggledGroups[`${pathname}:${groupId}`] ?? true;
    }
    return toggledGroups[groupId] ?? groupId === "overview";
  }

  function toggleGroup(groupId: string) {
    const currentlyOpen = isGroupOpen(groupId);
    const key = groupId === activeGroupId ? `${pathname}:${groupId}` : groupId;
    setToggledGroups((prev) => ({ ...prev, [key]: !currentlyOpen }));
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const stored = readStoredLanguage();
      if (stored) setLanguageState(stored);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!finance) return;
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch("/api/approvals", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(`Approvals request failed (${response.status}).`);
        const data = await response.json() as { kpis: { awaitingMyAction: number; pendingAccountant: number; pendingAdmin: number; pendingStaff: number } };
        if (!controller.signal.aborted) setApprovalCount(isAdmin
          ? data.kpis.pendingAccountant + data.kpis.pendingAdmin + data.kpis.pendingStaff
          : data.kpis.awaitingMyAction);
      } catch (error) { if (!controller.signal.aborted) console.error("Could not refresh approval count:", error); }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("shehry:approvals-changed", refresh);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener("focus", refresh); window.removeEventListener("shehry:approvals-changed", refresh); };
  }, [finance, isAdmin, pathname]);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 768px)");
    const update = () => { if (media.matches) setMenuOpen(false); };
    const timer = window.setTimeout(update, 0);
    media.addEventListener("change", update);
    return () => { window.clearTimeout(timer); media.removeEventListener("change", update); };
  }, []);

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
          if (!readStoredLanguage()) {
            setLanguageState(session.preferredLang);
          }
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
      <SessionUserContext.Provider value={user}>
      <ManagerContext.Provider value={{ shops, selectedShop, loading: !manager, error: manager?.error ?? false }}>
      <CompanyLabelsProvider adminId={finance && user ? user.id : null} lockedSlot={user?.companyScopeSlot ?? null} language={language}>
      <div className="app-shell flex h-dvh w-full flex-col overflow-hidden">
        <header className="relative z-40 h-16 w-full shrink-0 border-b border-brand-gold/40 bg-brand-navy text-white">
          <div className="flex h-full w-full items-center gap-1 px-2 sm:gap-4 sm:px-4">
            {finance && <button type="button" aria-label={language === "ar" ? "تبديل قائمة التنقل" : "Toggle navigation"}
              aria-expanded={menuOpen} aria-controls="admin-navigation" onClick={() => setMenuOpen((open) => !open)}
              className="rounded border border-brand-gold/40 p-2 text-brand-gold-highlight hover:bg-brand-navy-hover md:hidden">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
            </button>}
            <Link
              href="/"
              dir="ltr"
              title={finance ? (language === "ar" ? "لوحة التحكم" : "Dashboard") : undefined}
              aria-current={finance && pathname === "/" ? "page" : undefined}
              className={`inline-flex shrink-0 items-center gap-1 text-xs font-bold tracking-tight text-brand-gold-highlight sm:gap-2 sm:text-lg ${finance ? "cursor-pointer rounded transition-colors hover:bg-brand-navy-hover focus-visible:outline-2 focus-visible:outline-brand-gold-highlight" : ""}`}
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
              {finance && <AlertBell data={alerts.data} error={alerts.error} ar={language === "ar"} />}
              {user && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {finance && <>
                    <span className="hidden lg:inline">{user.fullName}</span>
                    <span className="hidden rounded border border-brand-gold/40 px-2 py-1 text-brand-gold-highlight lg:inline">
                      {isAdmin ? (language === "ar" ? "مدير النظام" : "Admin") : (language === "ar" ? "محاسب" : "Accountant")}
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
          {menuOpen && finance && <button type="button" aria-label={language === "ar" ? "إغلاق قائمة التنقل" : "Close navigation"}
            className="fixed inset-0 top-16 z-20 bg-black/50 md:hidden print:hidden" onClick={() => setMenuOpen(false)} />}
          {finance && (
            <aside id="admin-navigation"
              className={`sidebar-scroll absolute inset-y-0 start-0 z-30 w-64 shrink-0 overflow-x-hidden overflow-y-auto bg-brand-navy py-3 text-white transition-[width,transform,visibility] duration-200 md:visible md:relative md:translate-x-0 md:rtl:translate-x-0 print:hidden ${menuOpen ? "visible translate-x-0" : "invisible -translate-x-full rtl:translate-x-full"} ${sidebarExpanded ? "md:w-64" : "md:w-16"}`}
              onMouseEnter={() => setSidebarHover(true)} onMouseLeave={() => setSidebarHover(false)}
              onFocusCapture={(event) => { if (event.target.matches(":focus-visible")) setSidebarFocus(true); }}
              onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setSidebarFocus(false); }}
              onClick={(event) => { if ((event.target as HTMLElement).closest("a")) setMenuOpen(false); }}>
              <nav aria-label={language === "ar" ? "التنقل" : "Navigation"} className="space-y-2 px-2 pb-4">
                {navGroups.map((group, groupIndex) => {
                  const open = isGroupOpen(group.id);
                  const groupLabel = language === "ar" ? group.ar : group.en;
                  const showFull = sidebarExpanded || menuOpen;
                  return (
                    <div key={group.id} className={groupIndex > 0 ? "border-t border-white/10 pt-2" : ""}>
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-controls={`nav-group-${group.id}`}
                        onClick={() => toggleGroup(group.id)}
                        title={groupLabel}
                        className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-brand-gold-highlight/90 transition-colors hover:bg-brand-navy-hover focus-visible:outline-2 focus-visible:outline-brand-gold ${showFull ? "justify-between" : open ? "md:hidden" : "justify-center md:min-h-10"}`}
                      >
                        {!showFull && !open && (
                          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="hidden size-5 shrink-0 text-brand-gold-highlight/80 md:block">
                            <path d={group.items[0].icon} />
                          </svg>
                        )}
                        <span className={`truncate ${showFull ? "" : "md:hidden"}`}>{groupLabel}</span>
                        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                          className={`size-3.5 shrink-0 transition-transform duration-150 ${open ? "rotate-180" : ""} ${showFull ? "" : "md:hidden"}`}>
                          <path d="m6 9 6 6 6-6" />
                        </svg>
                      </button>
                      {open && (
                        <div id={`nav-group-${group.id}`} className="mt-1 space-y-0.5">
                          {group.items.map((item) => {
                            const label = language === "ar" ? item.ar : item.en;
                            const active = isNavItemActive(pathname, item.href);
                            return <Link key={item.href} href={item.href} aria-label={label} title={label} aria-current={active ? "page" : undefined}
                              className={`relative flex min-h-10 items-center gap-3 rounded border-s-2 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-brand-gold ${active ? "border-brand-gold bg-brand-navy-hover text-brand-gold-highlight" : "border-transparent text-white/95 hover:bg-brand-navy-hover"}`}>
                              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="size-5 shrink-0"><path d={item.icon} /></svg>
                              {item.href === "/alerts" && alertCount > 0 && <AlertIndicator className="absolute start-7 top-1" />}
                              <span className={`truncate whitespace-nowrap ${sidebarExpanded ? "" : "md:hidden"}`}>{label}</span>
                              {item.href === "/alerts" && alertCount > 0 && <span className={`rounded-full bg-brand-gold px-1.5 text-xs font-bold text-brand-navy ${showFull ? "ms-auto" : "absolute end-0 top-0"}`}>{alertCount}</span>}
                              {item.href === "/approvals" && approvalCount > 0 && <span className={`rounded-full bg-brand-gold px-1.5 text-xs font-bold text-brand-navy ${showFull ? "ms-auto" : "absolute end-0 top-0"}`}>{approvalCount}</span>}
                            </Link>;
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </nav>
            </aside>
          )}
          <main className="app-shell-main min-w-0 flex-1 overflow-y-auto px-4 py-8 text-foreground sm:px-8">
            <CompanyLabelsError language={language} />
            {children}
          </main>
        </div>
      </div>
      <PrintOptionsDialog language={language} />
      </CompanyLabelsProvider>
      </ManagerContext.Provider>
      </SessionUserContext.Provider>
    </LanguageContext.Provider>
  );
}
