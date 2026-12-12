export const salesSettlementLabels: Record<string, [string, string]> = {
  OWN_STORE: ["Own store", "متجر مملوك"],
  PARTNER_FIXED_PAYOUT: ["Partner fixed payout", "دفعة شريك ثابتة"],
  VARIABLE_ASSET_RECEIPT: ["Variable asset receipt", "إيراد أصول متغير"],
};

export function formatSalesMoney(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return `${whole}.${(fraction + "00").slice(0, 2)}`;
}
