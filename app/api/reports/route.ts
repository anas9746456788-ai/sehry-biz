import { connection } from "next/server";
import { apiError } from "@/lib/api";
import { assertShopAccess, enforceSlotScope, requireFinanceAccess } from "@/lib/auth";
import { getFinancialReport, parseReportFilters } from "@/lib/financial-reports";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const filters = parseReportFilters(new URL(request.url).searchParams);
    filters.scope = enforceSlotScope(user, filters.scope);
    await assertShopAccess(user, filters.shopId);
    return jsonResponse(await getFinancialReport(filters), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
