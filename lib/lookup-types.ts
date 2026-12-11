export const lookupTypes = [
  "shop-categories", "expense-categories", "job-positions", "departments",
  "banks", "nationalities", "card-mdr-rates", "chart-of-accounts",
] as const;

export type LookupType = typeof lookupTypes[number];
export type WritableLookupType = Exclude<LookupType, "chart-of-accounts">;
export const cardTypes = ["MADA", "VISA", "MASTERCARD", "AMEX", "OTHER"] as const;

export function isLookupType(value: string): value is LookupType {
  return lookupTypes.some((type) => type === value);
}

export type LookupRow = {
  id: string;
  nameEn?: string;
  nameAr?: string;
  isActive?: boolean;
  wpsBankCode?: string | null;
  isoCode?: string | null;
  coaAccountId?: string;
  coaAccount?: { id: string; accountCode: string; nameEn: string; nameAr: string };
  companyId?: string;
  company?: { id: string; companySlot: number; nameEn: string; nameAr: string };
  cardType?: string;
  defaultRatePct?: string;
  vatPct?: string;
  effectiveFrom?: string;
  accountCode?: string;
  accountType?: string;
  isSystemAccount?: boolean;
};
