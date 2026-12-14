import { connection } from "next/server";
import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { companyScopeWhere, requireAdmin, requireFinanceAccess } from "@/lib/auth";
import { validateFiscalDates } from "@/lib/fiscal-period";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const companyIdParam = new URL(request.url).searchParams.get("companyId");
    const scoped = companyScopeWhere(user);
    let where: Prisma.FiscalPeriodWhereInput = scoped;
    if (companyIdParam && /^[1-9]\d*$/.test(companyIdParam)) {
      const companyId = BigInt(companyIdParam);
      if ("companyId" in scoped && scoped.companyId !== companyId) throw new ApiError(403, "ACCESS_DENIED");
      where = { ...where, companyId };
    }
    const rows = await prisma.fiscalPeriod.findMany({
      where,
      include: { company: true, lockedBy: { select: { fullName: true } }, reopenedBy: { select: { fullName: true } } },
      orderBy: [{ startDate: "desc" }, { id: "desc" }],
    });
    return jsonResponse(rows, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin();
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
    const b = body as Record<string, unknown>;
    if (typeof b.companyId !== "string" || !/^[1-9]\d*$/.test(b.companyId) ||
        typeof b.name !== "string" || typeof b.startDate !== "string" || typeof b.endDate !== "string") throw new ApiError(400, "INVALID_INPUT");
    const companyId = BigInt(b.companyId);
    const startDate = new Date(`${b.startDate}T00:00:00.000Z`);
    const endDate = new Date(`${b.endDate}T00:00:00.000Z`);
    const name = b.name as string;
    validateFiscalDates(name, startDate, endDate);
    const row = await prisma.$transaction(async (tx) => {
      const period = await tx.fiscalPeriod.create({ data: {
        companyId, name, startDate, endDate, status: "OPEN",
      } });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "fiscal_periods", recordId: period.id,
        action: "PERIOD_CREATE", newValuesJson: { companyId: companyId.toString(), name: period.name } } });
      return period;
    });
    return jsonResponse(row, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return Response.json({ error: "PERIOD_EXISTS" }, { status: 409 });
    return apiError(error);
  }
}
