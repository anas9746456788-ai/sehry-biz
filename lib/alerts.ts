import type { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { parseId } from "@/lib/auth";
import { companySelect } from "@/lib/companies";
import type { DashboardScope } from "@/lib/dashboard-types";
import { calculateExpiry, expiryDocuments, type ExpiryDocument, type ExpirySeverity } from "@/lib/expiry";

type EntityType = "ALL" | "EMPLOYEE" | "VEHICLE";
type SeverityFilter = "ALL" | "ACTION_REQUIRED" | ExpirySeverity;
export type AlertFilters = {
  scope: DashboardScope;
  entityType: EntityType;
  docType: "ALL" | ExpiryDocument;
  severity: SeverityFilter;
  shopId: bigint | null;
  search: string;
  limit: number | null;
};

export function parseAlertFilters(params: URLSearchParams): AlertFilters {
  const scope = params.get("scope") ?? "all";
  const entityType = params.get("entityType") ?? "ALL";
  const docType = params.get("docType") ?? "ALL";
  const severity = params.get("severity") ?? "ALL";
  const shop = params.get("shopId");
  const search = (params.get("search") ?? "").trim();
  const limit = params.get("limit");
  if (!["all", "slot1", "slot2"].includes(scope) ||
      !["ALL", "EMPLOYEE", "VEHICLE"].includes(entityType) ||
      !(docType === "ALL" || Object.prototype.hasOwnProperty.call(expiryDocuments, docType)) ||
      !["ALL", "ACTION_REQUIRED", "EXPIRED", "URGENT", "UPCOMING", "VALID"].includes(severity) ||
      (shop !== null && shop !== "" && !parseId(shop)) || search.length > 200 ||
      (limit !== null && (!/^[1-9]\d{0,3}$/.test(limit) || Number(limit) > 1000))) {
    throw new ApiError(400, "INVALID_ALERT_FILTER");
  }
  return {
    scope: scope as DashboardScope, entityType: entityType as EntityType,
    docType: docType as AlertFilters["docType"], severity: severity as SeverityFilter,
    shopId: shop ? parseId(shop) : null, search, limit: limit ? Number(limit) : null,
  };
}

const shopSelect = { id: true, shopCode: true, nameEn: true, nameAr: true } as const;
const companySummary = { id: true, companySlot: true, nameEn: true, nameAr: true } as const;

export async function getAlerts(tx: Prisma.TransactionClient, filters: AlertFilters, now = new Date()) {
  const slot = filters.scope === "all" ? undefined : filters.scope === "slot1" ? 1 : 2;
  const [employees, vehicles, companies, shops] = await Promise.all([
    tx.employee.findMany({
      where: { employmentStatus: "ACTIVE", ...(filters.shopId ? { shopId: filters.shopId } : {}),
        ...(slot ? { shop: { company: { companySlot: slot } } } : {}) },
      select: { id: true, empCode: true, nameEn: true, nameAr: true, saudiIdExp: true, baladiyaExp: true, passportExp: true,
        shop: { select: { ...shopSelect, company: { select: companySummary } } } },
    }),
    tx.vehicle.findMany({
      where: { status: { not: "INACTIVE" }, ...(filters.shopId ? { shopId: filters.shopId } : {}),
        ...(slot ? { company: { companySlot: slot } } : {}) },
      select: { id: true, vehicleCode: true, numberPlateEn: true, numberPlateAr: true, istimaraExp: true, tameenExp: true,
        fahasExp: true, operatingCardExp: true, company: { select: companySummary }, shop: { select: shopSelect } },
    }),
    tx.company.findMany({ select: companySelect, orderBy: { companySlot: "asc" } }),
    tx.shop.findMany({ where: slot ? { company: { companySlot: slot } } : {}, select: shopSelect, orderBy: { shopCode: "asc" } }),
  ]);
  type Item = {
    entityType: "EMPLOYEE" | "VEHICLE"; entityId: bigint; code: string; nameEn: string; nameAr: string;
    shop: { id: bigint; shopCode: string; nameEn: string; nameAr: string } | null;
    company: { id: bigint; companySlot: number; nameEn: string; nameAr: string };
    docType: ExpiryDocument; documentLabel: { en: string; ar: string }; expiryDate: Date;
    daysRemaining: number; severity: ExpirySeverity; detailUrl: string;
  };
  const items: Item[] = [];
  function add(base: Omit<Item, "docType" | "documentLabel" | "expiryDate" | "daysRemaining" | "severity">,
    documents: [ExpiryDocument, Date | null][]) {
    if (filters.entityType !== "ALL" && base.entityType !== filters.entityType) return;
    const needle = filters.search.toLocaleLowerCase();
    if (needle && ![base.code, base.nameEn, base.nameAr, base.shop?.shopCode, base.shop?.nameEn, base.shop?.nameAr,
      base.company.nameEn, base.company.nameAr].some((value) => value?.toLocaleLowerCase().includes(needle))) return;
    for (const [docType, expiryDate] of documents) {
      if (!expiryDate || (filters.docType !== "ALL" && filters.docType !== docType)) continue;
      items.push({ ...base, docType, documentLabel: expiryDocuments[docType], expiryDate, ...calculateExpiry(expiryDate, now) });
    }
  }
  for (const employee of employees) {
    const { company, ...shop } = employee.shop;
    add({ entityType: "EMPLOYEE", entityId: employee.id, code: employee.empCode, nameEn: employee.nameEn,
      nameAr: employee.nameAr, shop, company, detailUrl: `/employees/${employee.id}` },
    [["SAUDI_ID", employee.saudiIdExp], ["BALADIYA", employee.baladiyaExp], ["PASSPORT", employee.passportExp]]);
  }
  for (const vehicle of vehicles) {
    add({ entityType: "VEHICLE", entityId: vehicle.id, code: vehicle.vehicleCode, nameEn: vehicle.numberPlateEn,
      nameAr: vehicle.numberPlateAr, shop: vehicle.shop, company: vehicle.company, detailUrl: `/vehicles/${vehicle.id}` },
    [["ISTIMARA", vehicle.istimaraExp], ["TAMEEN", vehicle.tameenExp], ["FAHAS", vehicle.fahasExp], ["OPERATING_CARD", vehicle.operatingCardExp]]);
  }
  items.sort((a, b) => a.daysRemaining - b.daysRemaining || a.code.localeCompare(b.code) || a.docType.localeCompare(b.docType));
  const summary: Record<ExpirySeverity, number> = { EXPIRED: 0, URGENT: 0, UPCOMING: 0, VALID: 0 };
  for (const item of items) summary[item.severity]++;
  const filtered = items.filter((item) => filters.severity === "ALL" ||
    (filters.severity === "ACTION_REQUIRED" ? item.severity !== "VALID" : item.severity === filters.severity));
  return { summary, items: filters.limit ? filtered.slice(0, filters.limit) : filtered, companies, shops };
}
