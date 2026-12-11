import { apiError } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { connection } from "next/server";

export async function GET() {
  await connection();
  try {
    return Response.json(await requireAuth(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
