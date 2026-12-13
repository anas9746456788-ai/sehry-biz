import { Prisma, SalesChannelType } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { salesId } from "@/lib/sales";

export const salesChannelSelect = {
  id: true, companyId: true, nameEn: true, nameAr: true, channelType: true, commissionPercent: true,
  settlementDays: true, isActive: true, createdAt: true, updatedAt: true,
  company: { select: { nameEn: true, nameAr: true } },
} satisfies Prisma.SalesChannelSelect;
export type SalesChannelRecord = Prisma.SalesChannelGetPayload<{ select: typeof salesChannelSelect }>;

export function parseSalesChannel(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const v = body as Record<string, unknown>;
  if (typeof v.companyId !== "string" || typeof v.nameEn !== "string" || typeof v.nameAr !== "string" ||
    typeof v.channelType !== "string" || !Object.values(SalesChannelType).includes(v.channelType as SalesChannelType) ||
    typeof v.commissionPercent !== "string" || !/^\d{1,3}(?:\.\d{1,2})?$/.test(v.commissionPercent) ||
    typeof v.settlementDays !== "number" || !Number.isInteger(v.settlementDays) || v.settlementDays < 0 || v.settlementDays > 365 ||
    typeof v.isActive !== "boolean") throw new ApiError(400, "INVALID_INPUT");
  const nameEn = v.nameEn.trim(), nameAr = v.nameAr.trim(), commissionPercent = new Prisma.Decimal(v.commissionPercent);
  if (!nameEn || !nameAr || nameEn.length > 150 || nameAr.length > 150 || commissionPercent.gt(100)) throw new ApiError(400, "INVALID_INPUT");
  return { companyId: salesId(v.companyId), nameEn, nameAr, channelType: v.channelType as SalesChannelType,
    commissionPercent, settlementDays: v.settlementDays, isActive: v.isActive };
}
