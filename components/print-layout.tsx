"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import { useOptionalCompanyLabels } from "@/components/company-labels";
import { useLanguage, useSessionUser } from "@/components/app-shell";

export type PrintCompany = {
  nameEn: string;
  nameAr: string;
  vatTrn: string;
  crNumber: string;
  logoUrl?: string | null;
};

type PrintLayoutProps = {
  children: ReactNode;
  company?: PrintCompany;
  format?: "a4" | "thermal" | "labels" | "id-card-sheet";
  title: string;
  companyHeaders?: boolean;
  consolidated?: boolean;
  subtitle?: string;
  reference?: string;
  signatures?: boolean;
  signatureLabels?: string[];
  profile?: boolean;
  appendix?: ReactNode;
};

export function PrintCompanyHeader({ company }: { company: PrintCompany }) {
  return <header className="print-layout__company-header">
    <div className="print-layout__company-en" dir="ltr"><strong>{company.nameEn}</strong><p>CR No. {company.crNumber}</p><p>VAT TRN {company.vatTrn}</p></div>
    <div className="print-layout__logo-box">{company.logoUrl ? <Image src={company.logoUrl} alt={`${company.nameEn} logo`} width={140} height={64} unoptimized className="print-layout__company-logo" /> : <span className="print-layout__logo-fallback" aria-label="Shehry Biz">SB</span>}</div>
    <div className="print-layout__company-ar" lang="ar" dir="rtl"><strong>{company.nameAr}</strong><p>السجل التجاري {company.crNumber}</p><p>الرقم الضريبي {company.vatTrn}</p></div>
  </header>;
}

export function PrintSummary({ items }: { items: { label: string; value: string }[] }) {
  return <div data-print-summary className="print-summary">{items.map((item) => <div key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>)}</div>;
}

export function PrintInfoCard({ title, children }: { title: string; children: ReactNode }) {
  return <section data-print-section={title} className="print-info-card"><h2>{title}</h2><div className="print-info-card__body">{children}</div></section>;
}

export function PrintTotals({ title, items }: { title: string; items: { label: string; value: string }[] }) {
  return <section data-print-section={title} className="print-totals"><h2>{title}</h2>{items.map((item, index) =>
    <div key={item.label} className={index === items.length - 1 ? "print-totals__grand" : ""}><span>{item.label}</span><strong>{item.value} SAR</strong></div>)}</section>;
}

export function PrintLayout({
  children,
  company,
  format = "a4",
  title,
  companyHeaders = true,
  consolidated = true,
  subtitle,
  reference,
  signatures = true,
  signatureLabels,
  profile = false,
  appendix,
}: PrintLayoutProps) {
  const labels = useOptionalCompanyLabels();
  const { language } = useLanguage();
  const user = useSessionUser();
  const ar = language === "ar";
  if (format === "labels") {
    return <article className="print-layout print-layout--labels" data-print-layout data-label-sheet aria-label={title}
      style={{ backgroundColor: "#FFFFFF", color: "#0B1F3A" }}>{children}</article>;
  }
  if (format === "id-card-sheet") {
    return <article className="print-layout print-layout--id-card-sheet" data-print-layout data-id-card-sheet aria-label={title}
      style={{ backgroundColor: "#FFFFFF", color: "#0B1F3A" }}>{children}</article>;
  }
  return (
    <article
      className={`print-layout print-layout--${format}`}
      data-print-layout
      data-employee-profile={profile ? "" : undefined}
      dir={ar ? "rtl" : "ltr"}
      lang={language}
      aria-label={title}
      style={{ backgroundColor: "#FFFFFF", color: "#0B1F3A" }}
    >
      {companyHeaders && (company ? <PrintCompanyHeader company={company} /> : consolidated && labels?.companies.map((item) => <PrintCompanyHeader key={item.id} company={item} />))}
      <div className="print-layout__title-strip"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
        <div className="print-layout__title-meta">{reference && <strong dir="auto">{reference}</strong>}
          <p>{ar ? "العملة" : "Currency"}: SAR</p>
          <p>{ar ? "طبع بواسطة" : "Printed by"}: {user?.fullName ?? "—"}</p>
          <p>{ar ? "طبع في" : "Printed"}: <time data-print-timestamp /></p></div></div>
      {children}
      {signatures && <div className="print-signatures">
        {(signatureLabels ?? [ar ? "أعده" : "Prepared By", ar ? "راجعه" : "Reviewed By", ar ? "اعتمده" : "Approved By"]).map((caption) => <div data-print-signatures key={caption}><span />{caption}</div>)}
        <div data-print-stamp className="print-stamp">{ar ? "ختم الشركة" : "Company Stamp"}</div>
      </div>}
      <footer className="print-metadata"><span>Shehry_Biz</span><time data-print-timestamp /></footer>
      {appendix}
    </article>
  );
}
