import { inputClass } from "@/components/company-shared";

export function LockedId({ label, code }: { label: string; code: string }) {
  return <label className="block text-sm font-medium">{label}<span className="relative block">
    <input readOnly aria-readonly="true" value={code} dir="ltr" className={`${inputClass} border-brand-gold/60 bg-brand-navy pr-10 font-semibold text-brand-gold-highlight`} />
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-brand-gold-highlight">
      <path d="M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3" />
    </svg></span></label>;
}
