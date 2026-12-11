import Image from "next/image";
import type { ReactNode } from "react";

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
  format?: "a4" | "thermal";
  title: string;
};

export function PrintLayout({
  children,
  company,
  format = "a4",
  title,
}: PrintLayoutProps) {
  return (
    <article
      className={`print-layout print-layout--${format}`}
      data-print-layout
      aria-label={title}
      style={{ backgroundColor: "#FFFFFF", color: "#0B1F3A" }}
    >
      {company && <header
        className="print-layout__company-header"
        style={{ borderBottomColor: "#C89B3C" }}
      >
        {company.logoUrl ? (
          <Image
            src={company.logoUrl}
            alt={`${company.nameEn} logo`}
            width={60}
            height={60}
            unoptimized
            className="print-layout__company-logo"
          />
        ) : null}
        <div className="print-layout__company-names">
          <p>{company.nameEn}</p>
          <p lang="ar" dir="rtl">
            {company.nameAr}
          </p>
        </div>
        <dl className="print-layout__company-details">
          <div>
            <dt>VAT TRN</dt>
            <dd>{company.vatTrn}</dd>
          </div>
          <div>
            <dt>CR No.</dt>
            <dd>{company.crNumber}</dd>
          </div>
        </dl>
      </header>}
      <h1 className="mb-6 text-xl font-bold">{title}</h1>
      {children}
    </article>
  );
}
