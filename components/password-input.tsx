"use client";

import { useId, useState } from "react";
import type { ComponentProps } from "react";
import { useLanguage } from "@/components/app-shell";

type Props = Omit<ComponentProps<"input">, "type" | "id"> & { label: string };

export function PasswordInput({ label, className = "", ...props }: Props) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  const { language } = useLanguage();
  const ar = language === "ar";
  const toggleLabel = visible
    ? (ar ? "إخفاء كلمة المرور" : "Hide password")
    : (ar ? "إظهار كلمة المرور" : "Show password");
  return <div className="text-sm font-medium">
    <label htmlFor={id}>{label}</label>
    <div className="relative">
      <input {...props} id={id} type={visible ? "text" : "password"} className={`${className} pe-12`} />
      <button type="button" aria-label={toggleLabel} aria-pressed={visible}
        onClick={() => setVisible((current) => !current)}
        className="absolute inset-y-0 end-0 flex items-center px-3 text-muted hover:text-brand-gold focus-visible:outline-2 focus-visible:outline-brand-gold">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {visible && <path strokeLinecap="round" d="M4 20 20 4" />}
        </svg>
      </button>
    </div>
  </div>;
}
