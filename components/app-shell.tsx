"use client";

import { createContext, useContext, useEffect, useState } from "react";
import Link from "next/link";
import type { ReactNode } from "react";

export type AppLanguage = "en" | "ar";
type AppTheme = "light" | "dark";

type LanguageContextValue = {
  language: AppLanguage;
  setLanguage: (language: AppLanguage) => void;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function useLanguage(): LanguageContextValue {
  const context = useContext(LanguageContext);

  if (!context) {
    throw new Error("useLanguage must be used within the Shehry_Biz app shell.");
  }

  return context;
}

export function AppShell({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<AppLanguage>("en");

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  }, [language]);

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

  return (
    <LanguageContext.Provider value={{ language, setLanguage }}>
      <div className="flex min-h-screen flex-col">
        <header className="border-b border-brand-gold/40 bg-brand-navy text-white">
          <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-8">
            <Link
              href="/"
              dir="ltr"
              className="text-lg font-bold tracking-tight text-brand-gold-highlight"
            >
              Shehry_Biz
            </Link>
            <div className="flex items-center gap-3">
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
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 text-foreground sm:px-8">
          {children}
        </main>
      </div>
    </LanguageContext.Provider>
  );
}
