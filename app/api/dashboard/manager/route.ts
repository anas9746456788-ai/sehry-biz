import { connection } from "next/server";
import { apiError } from "@/lib/api";
import { AuthError, getAuthorizedShopIds, requireAuth } from "@/lib/auth";
import { getManagerDashboard } from "@/lib/dashboard";
import { jsonResponse } from "@/lib/serialize";

export async function GET() {
  await connection();
  try {
    const session = await requireAuth();
    if (session.role !== "SHOP_MANAGER") throw new AuthError(403, "Shop manager access required.");
    const userId = BigInt(session.id);
    const shopIds = await getAuthorizedShopIds(userId);
    return jsonResponse({ shops: await getManagerDashboard(userId, shopIds) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
