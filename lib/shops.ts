import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";
import { parseId } from "@/lib/auth";
import { companySelect } from "@/lib/companies";
import { settlementTypes } from "@/lib/shop-shared";

export const shopSelect = {
  id: true, shopCode: true, companyId: true, categoryId: true, nameEn: true, nameAr: true,
  photoUrl: true, googleMapUrl: true, latitude: true, longitude: true, settlementType: true,
  status: true, createdAt: true, company: { select: companySelect },
  category: { select: { id: true, nameEn: true, nameAr: true, isActive: true } },
  userAssignments: {
    where: { user: { role: { roleCode: "SHOP_MANAGER" } } },
    select: { user: { select: { id: true, username: true, fullName: true, isActive: true } } },
    orderBy: { userId: "asc" },
  },
} satisfies Prisma.ShopSelect;

export type ShopRecord = Prisma.ShopGetPayload<{ select: typeof shopSelect }>;

export function parseShopInput(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const value = body as Record<string, unknown>;
  function required(key: string, max: number): string {
    const field = value[key];
    if (typeof field !== "string" || !field.trim() || field.trim().length > max) throw new ApiError(400, "INVALID_INPUT");
    return field.trim();
  }
  function id(key: string): bigint {
    const field = value[key];
    const result = typeof field === "string" ? parseId(field) : null;
    if (!result) throw new ApiError(400, "INVALID_REFERENCE");
    return result;
  }
  function coordinate(key: string, limit: number): Prisma.Decimal | null {
    const field = value[key];
    if (field === undefined || field === null || field === "") return null;
    if ((typeof field !== "string" && typeof field !== "number") ||
        !/^-?\d{1,3}(?:\.\d{1,7})?$/.test(String(field))) throw new ApiError(400, "INVALID_COORDINATES");
    const result = new Prisma.Decimal(String(field));
    if (result.abs().greaterThan(limit)) throw new ApiError(400, "INVALID_COORDINATES");
    return result;
  }
  const latitude = coordinate("latitude", 90);
  const longitude = coordinate("longitude", 180);
  if ((latitude === null) !== (longitude === null)) throw new ApiError(400, "INVALID_COORDINATES");
  const url = value.googleMapUrl;
  let googleMapUrl: string | null = null;
  if (url !== undefined && url !== null && url !== "") {
    if (typeof url !== "string" || url.trim().length > 2048) throw new ApiError(400, "INVALID_MAP_URL");
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new ApiError(400, "INVALID_MAP_URL");
      googleMapUrl = parsed.href;
    } catch (error) {
      if (error instanceof TypeError) throw new ApiError(400, "INVALID_MAP_URL");
      throw error;
    }
  }
  const settlementType = required("settlementType", 30);
  if (!settlementTypes.some((type) => type === settlementType)) throw new ApiError(400, "INVALID_INPUT");
  if (value.status !== "ACTIVE" && value.status !== "INACTIVE") throw new ApiError(400, "INVALID_INPUT");
  return {
    companyId: id("companyId"), categoryId: id("categoryId"), nameEn: required("nameEn", 200),
    nameAr: required("nameAr", 200), settlementType, googleMapUrl, latitude, longitude, status: value.status,
  };
}

export async function assertShopReferences(tx: Prisma.TransactionClient, companyId: bigint, categoryId: bigint) {
  const [company, category] = await Promise.all([
    tx.company.findUnique({ where: { id: companyId }, select: { companySlot: true } }),
    tx.shopCategory.findUnique({ where: { id: categoryId }, select: { id: true } }),
  ]);
  if (!company || (company.companySlot !== 1 && company.companySlot !== 2) || !category) {
    throw new ApiError(400, "INVALID_REFERENCE");
  }
}

export async function nextShopCode(tx: Prisma.TransactionClient): Promise<string> {
  await tx.$executeRaw`LOCK TABLE "shops" IN SHARE ROW EXCLUSIVE MODE`;
  const rows = await tx.$queryRaw<{ max_code: string }[]>`
    SELECT COALESCE(MAX(SUBSTRING("shop_code" FROM 5)::bigint), 0)::text AS max_code
    FROM "shops" WHERE "shop_code" ~ '^SHP-[0-9]{4,16}$'
  `;
  const next = BigInt(rows[0].max_code) + BigInt(1);
  if (next > BigInt("9999999999999999")) throw new ApiError(409, "SHOP_CODE_EXHAUSTED");
  return `SHP-${next.toString().padStart(4, "0")}`;
}

export function shopError(error: unknown): Response {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return Response.json({ error: "DUPLICATE_SHOP_CODE" }, { status: 409 });
    if (error.code === "P2003") return Response.json({ error: "INVALID_REFERENCE" }, { status: 400 });
  }
  return apiError(error);
}
