import { connection } from "next/server";
import { apiError } from "@/lib/api";
import { enforceSlotScope, requireFinanceAccess, visibleCompanies } from "@/lib/auth";
import { getAdminDashboard, parseDashboardScope } from "@/lib/dashboard";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const scope = enforceSlotScope(user, parseDashboardScope(new URL(request.url).searchParams.get("scope")));
    const dashboard = await getAdminDashboard(scope);
    return jsonResponse({ ...dashboard, companies: visibleCompanies(user, dashboard.companies) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
