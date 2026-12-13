import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { apiError } from "@/lib/api";
import { getAlerts, parseAlertFilters } from "@/lib/alerts";
import { assertShopAccess, enforceSlotScope, requireFinanceAccess, visibleCompanies } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const filters = parseAlertFilters(new URL(request.url).searchParams);
    filters.scope = enforceSlotScope(user, filters.scope);
    await assertShopAccess(user, filters.shopId);
    const result = await prisma.$transaction((tx) => getAlerts(tx, filters), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return jsonResponse({ ...result, companies: visibleCompanies(user, result.companies) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
