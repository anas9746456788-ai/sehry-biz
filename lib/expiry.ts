export const expiryDocuments = {
  SAUDI_ID: { en: "Saudi ID / Iqama", ar: "الهوية السعودية / الإقامة" },
  BALADIYA: { en: "Baladiya health card", ar: "الشهادة الصحية" },
  PASSPORT: { en: "Passport", ar: "جواز السفر" },
  ISTIMARA: { en: "Istimara", ar: "الاستمارة" },
  TAMEEN: { en: "Insurance", ar: "التأمين" },
  FAHAS: { en: "Inspection", ar: "الفحص" },
  OPERATING_CARD: { en: "Operating card", ar: "بطاقة التشغيل" },
} as const;

export type ExpiryDocument = keyof typeof expiryDocuments;
export type ExpirySeverity = "EXPIRED" | "URGENT" | "UPCOMING" | "VALID";
export const expirySeverities: ExpirySeverity[] = ["EXPIRED", "URGENT", "UPCOMING", "VALID"];
export const expiryLabels: Record<ExpirySeverity, { en: string; ar: string; className: string }> = {
  EXPIRED: { en: "Expired", ar: "منتهي", className: "text-status-danger border-status-danger" },
  URGENT: { en: "0–3 Days", ar: "٠–٣ أيام", className: "text-status-expiry-orange border-status-expiry-orange" },
  UPCOMING: { en: "4–15 Days", ar: "٤–١٥ يومًا", className: "text-status-expiry-yellow border-status-expiry-yellow" },
  VALID: { en: "Valid (>15 Days)", ar: "ساري (أكثر من ١٥ يومًا)", className: "text-status-success border-status-success" },
};

export function saudiToday(now = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => {
    const part = parts.find((item) => item.type === type);
    if (!part) throw new Error(`Missing ${type} in Saudi calendar date.`);
    return Number(part.value);
  };
  return new Date(Date.UTC(value("year"), value("month") - 1, value("day")));
}

export function calculateExpiry(expiry: Date, now = new Date()): { daysRemaining: number; severity: ExpirySeverity } {
  const day = Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth(), expiry.getUTCDate());
  const daysRemaining = (day - saudiToday(now).getTime()) / 86_400_000;
  const severity = daysRemaining < 0 ? "EXPIRED" : daysRemaining <= 3 ? "URGENT" : daysRemaining <= 15 ? "UPCOMING" : "VALID";
  return { daysRemaining, severity };
}
