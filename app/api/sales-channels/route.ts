import { connection } from "next/server";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { enforceCompanyId, requireAdmin, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { salesId } from "@/lib/sales";
import { parseSalesChannel, salesChannelSelect } from "@/lib/sales-channels";
import { jsonResponse, serializeForJson } from "@/lib/serialize";
import { Prisma } from "@prisma/client";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const requested = new URL(request.url).searchParams.get("companyId");
    const companyId = enforceCompanyId(user, requested ? salesId(requested) : undefined);
    return jsonResponse(await prisma.salesChannel.findMany({
      where: companyId ? { companyId } : {},
      select: salesChannelSelect, orderBy: [{ companyId: "asc" }, { nameEn: "asc" }],
    }), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    const user = await requireAdmin();
    assertSameOrigin(request);
    const input = parseSalesChannel(await readJson(request));
    const channel = await prisma.$transaction(async (tx) => {
      if (!await tx.company.findUnique({ where: { id: input.companyId }, select: { id: true } })) throw new ApiError(400, "INVALID_REFERENCE");
      const record = await tx.salesChannel.create({ data: input, select: salesChannelSelect });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "sales_channels", recordId: record.id,
        action: "CHANNEL_CREATED", newValuesJson: serializeForJson(record) as Prisma.InputJsonObject } });
      return record;
    });
    return jsonResponse(channel, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return apiError(new ApiError(409, "DUPLICATE_CHANNEL"));
    return apiError(error);
  }
}
