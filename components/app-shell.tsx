"use client";

import { createContext, useContext, useEffect, useState } from "react";
import Link from "next/link";
import type { ReactNode } from "react";

export type AppLanguage = "en" | "ar";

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

  return (
    <LanguageContext.Provider value={{ language, setLanguage }}>
      <div className="flex min-h-screen flex-col">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-8">
            <Link
              href="/"
              dir="ltr"
              className="text-lg font-bold tracking-tight text-[var(--brand)]"
            >
              Shehry_Biz
            </Link>
            <nav aria-label={language === "ar" ? "اختيار اللغة" : "Language selection"}>
              <div className="flex rounded-lg border border-slate-200 p-1">
                <button
                  type="button"
                  aria-pressed={language === "en"}
                  onClick={() => setLanguage("en")}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                    language === "en"
                      ? "bg-[var(--brand)] text-white"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  English
                </button>
                <button
                  type="button"
                  aria-pressed={language === "ar"}
                  onClick={() => setLanguage("ar")}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                    language === "ar"
                      ? "bg-[var(--brand)] text-white"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  العربية
                </button>
              </div>
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-8">
          {children}
        </main>
      </div>
    </LanguageContext.Provider>
  );
}
