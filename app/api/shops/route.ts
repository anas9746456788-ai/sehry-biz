import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { settlementTypes } from "@/lib/shop-shared";
import { assertShopReferences, nextShopCode, parseShopInput, shopError, shopSelect } from "@/lib/shops";

export async function GET(request: Request) {
  await connection();
  try {
    await requireAdmin();
    const params = new URL(request.url).searchParams;
    const slot = params.get("companySlot") || "ALL";
    const category = params.get("categoryId") || "";
    const settlement = params.get("settlementType") || "";
    const status = params.get("status") || "";
    const search = (params.get("search") || "").trim();
    const categoryId = category ? parseId(category) : undefined;
    if (!["ALL", "1", "2"].includes(slot) || (category && !categoryId) ||
        (settlement && !settlementTypes.some((type) => type === settlement)) ||
        (status && !["ACTIVE", "INACTIVE"].includes(status)) || search.length > 200) {
      throw new ApiError(400, "INVALID_FILTER");
    }
    const where: Prisma.ShopWhereInput = {
      ...(slot !== "ALL" ? { company: { companySlot: Number(slot) } } : {}),
      ...(categoryId ? { categoryId } : {}),
      ...(settlement ? { settlementType: settlement } : {}),
      ...(status ? { status } : {}),
      ...(search ? { OR: ["shopCode", "nameEn", "nameAr"].map((key) => ({ [key]: { contains: search, mode: "insensitive" } })) } : {}),
    };
    const shops = await prisma.shop.findMany({ where, select: shopSelect, orderBy: { id: "asc" } });
    return jsonResponse(shops, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return shopError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    await requireAdmin();
    const input = parseShopInput(await readJson(request));
    const shop = await prisma.$transaction(async (tx) => {
      const shopCode = await nextShopCode(tx);
      await assertShopReferences(tx, input.companyId, input.categoryId);
      return tx.shop.create({ data: { ...input, shopCode }, select: shopSelect });
    });
    return jsonResponse(shop, { status: 201 });
  } catch (error) {
    return shopError(error);
  }
}
