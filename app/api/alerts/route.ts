import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { apiError } from "@/lib/api";
import { getAlerts, parseAlertFilters } from "@/lib/alerts";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    await requireAdmin();
    const filters = parseAlertFilters(new URL(request.url).searchParams);
    const result = await prisma.$transaction((tx) => getAlerts(tx, filters), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return jsonResponse(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
