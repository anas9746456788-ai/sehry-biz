import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { isLookupType } from "@/lib/lookup-types";
import { listLookups, lookupError, parseLookupInput, saveLookup } from "@/lib/lookups";
import { jsonResponse } from "@/lib/serialize";

type Context = { params: Promise<{ type: string }> };

export async function GET(_request: Request, { params }: Context) {
  await connection();
  try {
    await requireAdmin();
    const { type } = await params;
    if (!isLookupType(type)) throw new ApiError(404, "NOT_FOUND");
    return jsonResponse(await listLookups(type), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return lookupError(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    assertSameOrigin(request);
    await requireAdmin();
    const { type } = await params;
    if (!isLookupType(type)) throw new ApiError(404, "NOT_FOUND");
    if (type === "chart-of-accounts") throw new ApiError(405, "READ_ONLY");
    const input = parseLookupInput(type, await readJson(request));
    return jsonResponse(await saveLookup(input), { status: 201 });
  } catch (error) {
    return lookupError(error);
  }
}
