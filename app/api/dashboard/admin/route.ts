import { connection } from "next/server";
import { apiError } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { getAdminDashboard, parseDashboardScope } from "@/lib/dashboard";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    await requireAdmin();
    const scope = parseDashboardScope(new URL(request.url).searchParams.get("scope"));
    return jsonResponse(await getAdminDashboard(scope), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
