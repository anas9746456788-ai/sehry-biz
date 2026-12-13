"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { Company } from "@/components/company-shared";

export type CompanyScope = "all" | "slot1" | "slot2";
type Labels = { nameForSlot: (slot: number) => string; updateCompany: (company: Company) => void; companies: Company[]; failed: boolean;
  scopeOptions: CompanyScope[]; lockedScope: "slot1" | "slot2" | null };
const CompanyLabelsContext = createContext<Labels | null>(null);
const allScopes: CompanyScope[] = ["all", "slot1", "slot2"];

export function CompanyLabelsProvider({ adminId, lockedSlot = null, language, children }: { adminId: string | null; lockedSlot?: number | null; language: "en" | "ar"; children: ReactNode }) {
  const [cache, setCache] = useState<{ userId: string; companies: Company[]; failed: boolean } | null>(null);
  useEffect(() => {
    if (!adminId) return;
    const controller = new AbortController();
    fetch("/api/companies", { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(`Company request failed (${response.status}).`);
      return response.json() as Promise<Company[]>;
    }).then((companies) => { if (!controller.signal.aborted) setCache({ userId: adminId, companies, failed: false }); })
      .catch((error: unknown) => { if (!controller.signal.aborted) { console.error("Could not load company names:", error); setCache({ userId: adminId, companies: [], failed: true }); } });
    return () => controller.abort();
  }, [adminId]);
  const updateCompany = useCallback((company: Company) => {
    if (!adminId) return;
    setCache((previous) => ({ userId: adminId, failed: previous?.userId === adminId ? previous.failed : true,
      companies: [...(previous?.userId === adminId ? previous.companies : []).filter((item) => item.id !== company.id), company] }));
  }, [adminId]);
  const current = cache?.userId === adminId && adminId ? cache : null;
  const nameForSlot = (slot: number) => {
    if (!current) return language === "ar" ? "جارٍ التحميل…" : "Loading…";
    if (current.failed) return language === "ar" ? "غير متاح" : "Unavailable";
    const company = current.companies.find((item) => item.companySlot === slot);
    return company ? (language === "ar" ? company.nameAr : company.nameEn) : language === "ar" ? `الشركة ${slot}` : `Company ${slot}`;
  };
  const lockedScope = lockedSlot === 1 ? "slot1" : lockedSlot === 2 ? "slot2" : null;
  return <CompanyLabelsContext.Provider value={{ nameForSlot, updateCompany, companies: current?.companies ?? [], failed: current?.failed ?? false,
    scopeOptions: lockedScope ? [lockedScope] : allScopes, lockedScope }}>{children}</CompanyLabelsContext.Provider>;
}

export function useOptionalCompanyLabels() { return useContext(CompanyLabelsContext); }

export function useCompanyLabels() {
  const context = useContext(CompanyLabelsContext);
  if (!context) throw new Error("Company labels require the app shell.");
  return context;
}
