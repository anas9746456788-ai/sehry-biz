import { connection } from "next/server";
import { ApiError } from "@/lib/api";
import { getAuthorizedShopIds, rejectAccountant, requireAuth } from "@/lib/auth";
import { employeeError } from "@/lib/employees";
import { jsonResponse } from "@/lib/serialize";
import { listTransfers, transferId } from "@/lib/transfers";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireAuth();
    rejectAccountant(user);
    const query = new URL(request.url).searchParams;
    const slot = query.get("scope") || "all", shop = query.get("shopId"), employee = query.get("employeeId");
    if (!["all", "slot1", "slot2"].includes(slot)) throw new ApiError(400, "INVALID_FILTER");
    const shopId = shop ? transferId(shop) : undefined, employeeId = employee ? transferId(employee) : undefined;
    const ids = user.role === "SHOP_MANAGER" ? await getAuthorizedShopIds(BigInt(user.id)) : null;
    if (ids && ((shopId && !ids.includes(shopId)) || slot !== "all")) throw new ApiError(403, "ACCESS_DENIED");
    return jsonResponse(await listTransfers(ids, { shopId, employeeId, slot: slot === "all" ? undefined : slot === "slot1" ? 1 : 2 }),
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return employeeError(error); }
}
