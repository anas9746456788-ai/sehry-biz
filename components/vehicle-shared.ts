import type { JsonSafe } from "@/lib/serialize";
import type { vehicleResult } from "@/lib/vehicles";

export type Vehicle = JsonSafe<ReturnType<typeof vehicleResult>>;
export const vehicleDocuments = [
  { field: "istimaraDocUrl", expiry: "istimaraExp", en: "Istimara", ar: "الاستمارة" },
  { field: "tameenDocUrl", expiry: "tameenExp", en: "Insurance", ar: "التأمين" },
  { field: "fahasDocUrl", expiry: "fahasExp", en: "Inspection", ar: "الفحص" },
  { field: "operatingCardDocUrl", expiry: "operatingCardExp", en: "Operating card", ar: "بطاقة التشغيل" },
] as const;
export type VehicleDocField = typeof vehicleDocuments[number]["field"];
export function expiryStatus(expiry: string | null, hasNumber = true) {
  if (!expiry || !hasNumber) return "MISSING";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const diff = (Date.parse(`${expiry.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000;
  return diff < 0 ? "EXPIRED" : diff <= 15 ? "EXPIRING_SOON" : "VALID";
}
export function statusText(value: string, ar: boolean) {
  const labels: Record<string, [string, string]> = {
    ACTIVE: ["Active", "نشط"], INACTIVE: ["Inactive", "غير نشط"], MAINTENANCE: ["Maintenance", "صيانة"],
    MISSING: ["Missing", "غير متوفر"], EXPIRED: ["Expired", "منتهي"], EXPIRING_SOON: ["Expires within 15 days", "ينتهي خلال ١٥ يومًا"], VALID: ["Valid", "ساري"],
  };
  return labels[value]?.[ar ? 1 : 0] ?? value;
}
export function statusClass(status: string) {
  return status === "EXPIRED" || status === "MISSING" ? "border-status-danger text-status-danger"
    : status === "EXPIRING_SOON" ? "border-status-warning text-status-warning" : "border-status-success text-status-success";
}
