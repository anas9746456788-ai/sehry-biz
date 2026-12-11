"use client";

import { useLanguage } from "@/components/app-shell";

export default function Home() {
  const { language } = useLanguage();
  const isArabic = language === "ar";

  return (
    <section className="mx-auto max-w-3xl py-16 text-center sm:py-24">
      <p className="mb-4 text-sm font-semibold uppercase tracking-[0.18em] text-[var(--brand)]">
        {isArabic ? "منصة تشغيل الأعمال" : "Business operations platform"}
      </p>
      <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
        {isArabic ? "مرحبًا بك في شهري للأعمال" : "Welcome to Shehry_Biz"}
      </h1>
      <p className="mx-auto mt-5 max-w-xl text-lg leading-8 text-slate-600">
        {isArabic
          ? "منصة موحدة لإدارة التجزئة والعمليات، باللغتين العربية والإنجليزية."
          : "A bilingual workspace for retail and operations, built for English and Arabic."}
      </p>
    </section>
  );
}
