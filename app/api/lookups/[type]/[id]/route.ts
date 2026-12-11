import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { isLookupType } from "@/lib/lookup-types";
import { deleteLookup, findLookup, lookupError, updateLookup } from "@/lib/lookups";
import { jsonResponse } from "@/lib/serialize";

type Context = { params: Promise<{ type: string; id: string }> };

async function getTarget({ params }: Context) {
  const { type, id: rawId } = await params;
  const id = parseId(rawId);
  if (!isLookupType(type) || !id) throw new ApiError(404, "NOT_FOUND");
  return { type, id };
}

export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    await requireAdmin();
    const { type, id } = await getTarget(context);
    const row = await findLookup(type, id);
    if (!row) throw new ApiError(404, "NOT_FOUND");
    return jsonResponse(row, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return lookupError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    await requireAdmin();
    const { type, id } = await getTarget(context);
    if (type === "chart-of-accounts") throw new ApiError(405, "READ_ONLY");
    return jsonResponse(await updateLookup(type, id, await readJson(request)));
  } catch (error) {
    return lookupError(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    await requireAdmin();
    const { type, id } = await getTarget(context);
    if (type === "chart-of-accounts") throw new ApiError(405, "READ_ONLY");
    await deleteLookup(type, id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return lookupError(error);
  }
}
