import { Prisma } from "@prisma/client";
import { reverseJournal } from "@/lib/accounting";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { saudiToday } from "@/lib/expiry";
import { prisma } from "@/lib/prisma";
import { salesDate, salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";
import { bodyObject } from "@/lib/staff-ledger";
import { assertPeriodOpen } from "@/lib/fiscal-period";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const id = salesId((await params).id);
    const body = bodyObject(await readJson(request));
    if (typeof body.reason !== "string" || !body.reason.trim() || body.reason.trim().length > 500 ||
      typeof body.date !== "string") throw new ApiError(400, "INVALID_INPUT");
    const reason = body.reason.trim();
    const date = salesDate(body.date);
    if (date > saudiToday()) throw new ApiError(400, "INVALID_DATE");
    const result = await prisma.$transaction(async (tx) => {
      const entry = await tx.journalEntry.findUniqueOrThrow({ where: { id }, select: { companyId: true } });
      await assertPeriodOpen(tx, entry.companyId, date);
      return reverseJournal(tx, id, BigInt(user.id), date, reason);
    },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return jsonResponse(result, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return Response.json({ error: "JOURNAL_ALREADY_REVERSED" }, { status: 409 });
    }
    return apiError(error);
  }
}
