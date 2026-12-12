"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { PrintInfoCard, PrintLayout } from "@/components/print-layout";
import { buttonClass, companyErrorMessage, companyRows, exportCompanies, responseError } from "@/components/company-shared";
import type { Company } from "@/components/company-shared";
import { exportToPdf } from "@/lib/exports";

export function CompanyDetail({ id }: { id: string }) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const [company, setCompany] = useState<Company | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/companies/${encodeURIComponent(id)}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response));
        return response.json() as Promise<Company>;
      })
      .then(setCompany)
      .catch((error: unknown) => {
        console.error("Could not load company:", error);
        setError(error instanceof Error && error.message === "NOT_FOUND" ? "NOT_FOUND" : "SERVER_ERROR");
      }).finally(() => setLoading(false));
  }, [id]);

  async function excel() {
    if (!company) return;
    try {
      await exportCompanies([company], ar);
    } catch (error) {
      console.error("Could not export company:", error);
      setError("SERVER_ERROR");
    }
  }

  function print() {
    try {
      exportToPdf();
    } catch (error) {
      console.error("Could not print company:", error);
      setError("SERVER_ERROR");
    }
  }

  return <section>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">{ar ? "تفاصيل الشركة" : "Company details"}</h1>
      <div className="flex flex-wrap gap-2">
        <Link href="/companies" className={buttonClass}>{ar ? "العودة إلى الشركات" : "Back to companies"}</Link>
        <button type="button" className={buttonClass} disabled={!company} onClick={print}>{ar ? "طباعة A4 / PDF" : "Print A4 / PDF"}</button>
        <button type="button" className={buttonClass} disabled={!company} onClick={excel}>{ar ? "تصدير Excel" : "Export Excel"}</button>
      </div>
    </div>
    {error && <p role="alert" className="mb-4 text-status-danger">{companyErrorMessage(error, ar)}</p>}
    {loading && <p className="text-muted">{ar ? "جارٍ التحميل..." : "Loading..."}</p>}
    {company && <>
      <article className="rounded-xl border border-border bg-surface p-5">
        {company.logoUrl && <a href={company.logoUrl} target="_blank" rel="noopener noreferrer"
          aria-label={ar ? "فتح الشعار للتكبير" : "Open logo to zoom"}>
          <Image src={company.logoUrl} alt={ar ? "شعار الشركة" : "Company logo"} width={160} height={160} unoptimized
            className="mb-5 max-h-40 w-auto rounded border border-border bg-white object-contain p-2" />
        </a>}
        <dl className="grid gap-4 sm:grid-cols-2">
          {companyRows(company, ar).map((row) => <div key={row.label}>
            <dt className="text-sm text-muted">{row.label}</dt>
            <dd className="mt-1 break-words font-medium">{row.value}</dd>
          </div>)}
        </dl>
      </article>
      <div className="print-only">
        <PrintLayout company={company} title={ar ? "تفاصيل الشركة" : "Company details"}>
          <PrintInfoCard title={ar ? "تفاصيل الشركة" : "Company details"}><dl>{companyRows(company, ar).map((row) => <div key={row.label}>
            <dt className="font-bold">{row.label}</dt><dd className="break-words">{row.value}</dd>
          </div>)}</dl></PrintInfoCard>
        </PrintLayout>
      </div>
    </>}
  </section>;
}
