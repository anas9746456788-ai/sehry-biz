import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { salesId } from "@/lib/sales";
import { parseSalesChannel, salesChannelSelect } from "@/lib/sales-channels";
import { jsonResponse, serializeForJson } from "@/lib/serialize";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAdmin();
    assertSameOrigin(request);
    const id = salesId((await context.params).id), input = parseSalesChannel(await readJson(request));
    const channel = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales_channels WHERE id = ${id} FOR UPDATE`;
      const old = await tx.salesChannel.findUnique({ where: { id }, select: salesChannelSelect });
      if (!old) throw new ApiError(404, "NOT_FOUND");
      if (old.companyId !== input.companyId) throw new ApiError(409, "CHANNEL_COMPANY_IMMUTABLE");
      if (old.channelType !== input.channelType && await tx.dailySaleChannelBreakdown.count({ where: { salesChannelId: id } })) {
        throw new ApiError(409, "CHANNEL_TYPE_IN_USE");
      }
      const record = await tx.salesChannel.update({ where: { id }, data: input, select: salesChannelSelect });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "sales_channels", recordId: id,
        action: input.isActive === old.isActive ? "CHANNEL_UPDATED" : input.isActive ? "CHANNEL_ACTIVATED" : "CHANNEL_DEACTIVATED",
        oldValuesJson: serializeForJson(old) as Prisma.InputJsonObject,
        newValuesJson: serializeForJson(record) as Prisma.InputJsonObject } });
      return record;
    });
    return jsonResponse(channel);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return apiError(new ApiError(409, "DUPLICATE_CHANNEL"));
    return apiError(error);
  }
}
