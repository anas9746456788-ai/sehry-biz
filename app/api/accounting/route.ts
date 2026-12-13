import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { getAccountingReport } from "@/lib/accounting-report";
import { pendingAccountingCounts, syncPendingPostings } from "@/lib/accounting";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { enforceSlotScope, requireFinanceAccess } from "@/lib/auth";
import { parseDashboardScope } from "@/lib/dashboard";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { bodyObject } from "@/lib/staff-ledger";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    return jsonResponse(await getAccountingReport(request, user), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const body = bodyObject(await readJson(request));
    if (body.confirm !== true) throw new ApiError(400, "CONFIRMATION_REQUIRED");
    const scope = enforceSlotScope(user, typeof body.scope === "string" ? parseDashboardScope(body.scope) : "all");
    const slot = scope === "all" ? undefined : scope === "slot1" ? 1 : 2;
    const result = await prisma.$transaction(async (tx) => {
      const companies = await tx.company.findMany({ where: slot ? { companySlot: slot } : {}, select: { id: true } });
      const ids = companies.map((company) => company.id);
      const posted = await syncPendingPostings(tx, BigInt(user.id), ids, 50);
      const pending = await pendingAccountingCounts(tx, ids);
      return { ...posted, pending };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60000 });
    return jsonResponse(result);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return Response.json({ error: "JOURNAL_ALREADY_POSTED" }, { status: 409 });
    }
    return apiError(error);
  }
}
