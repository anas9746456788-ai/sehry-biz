export const settlementTypes = ["OWN_STORE", "PARTNER_FIXED_PAYOUT", "VARIABLE_ASSET_RECEIPT"] as const;
export type SettlementType = typeof settlementTypes[number];

export function mapUrl(url: string | null, latitude: string | null, longitude: string | null): string | null {
  if (url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href;
    } catch {
      return null;
    }
  }
  if (latitude !== null && longitude !== null &&
      /^-?\d{1,3}(?:\.\d{1,7})?$/.test(latitude) && /^-?\d{1,3}(?:\.\d{1,7})?$/.test(longitude) &&
      Math.abs(Number(latitude)) <= 90 && Math.abs(Number(longitude)) <= 180) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latitude},${longitude}`)}`;
  }
  return null;
}

export function settlementLabel(value: string, ar: boolean): string {
  const labels: Record<SettlementType, [string, string]> = {
    OWN_STORE: ["Own store", "فرع مملوك"],
    PARTNER_FIXED_PAYOUT: ["Partner fixed payout", "تسوية شريك ثابتة"],
    VARIABLE_ASSET_RECEIPT: ["Variable asset receipt", "استلام أصول متغير"],
  };
  return Object.prototype.hasOwnProperty.call(labels, value) ? labels[value as SettlementType][ar ? 1 : 0] : value;
}
