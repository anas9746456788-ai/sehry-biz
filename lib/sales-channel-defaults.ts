import type { Prisma } from "@prisma/client";

export const defaultSalesChannels = [
  { nameEn: "Own Delivery COD", nameAr: "توصيل ذاتي - دفع عند الاستلام", channelType: "OWN_COD", commissionPercent: "0", settlementDays: 0 },
  { nameEn: "HungerStation", nameAr: "هنقرستيشن", channelType: "DELIVERY_APP", commissionPercent: "22", settlementDays: 7 },
  { nameEn: "Jahez", nameAr: "جاهز", channelType: "DELIVERY_APP", commissionPercent: "20", settlementDays: 7 },
  { nameEn: "Keeta", nameAr: "كيتا", channelType: "DELIVERY_APP", commissionPercent: "18", settlementDays: 7 },
] as const;

// Idempotent: existing channels (matched by company + English name) are never modified.
export async function seedDefaultSalesChannels(client: Pick<Prisma.TransactionClient, "salesChannel">, companyId: bigint) {
  for (const channel of defaultSalesChannels) {
    await client.salesChannel.upsert({
      where: { companyId_nameEn: { companyId, nameEn: channel.nameEn } },
      update: {},
      create: { ...channel, companyId },
    });
  }
}
