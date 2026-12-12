import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, apiError } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { salesDate } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    await requireAdmin();
    const params = new URL(request.url).searchParams;
    const tableName = params.get("table") ?? "";
    const action = params.get("action") ?? "";
    const from = params.get("from");
    const to = params.get("to");
    if (tableName.length > 80 || action.length > 30) throw new ApiError(400, "INVALID_FILTER");
    const begin = from ? salesDate(from) : undefined;
    const endDate = to ? salesDate(to) : undefined;
    if (begin && endDate && begin > endDate) throw new ApiError(400, "INVALID_DATE");
    const end = endDate ? new Date(endDate.getTime() + 86400000) : undefined;
    const logs = await prisma.auditLog.findMany({
      where: {
        ...(tableName ? { tableName } : {}),
        ...(action ? { action } : {}),
        ...(begin || end ? { createdAt: { ...(begin ? { gte: begin } : {}), ...(end ? { lt: end } : {}) } } : {}),
      },
      select: { id: true, userId: true, tableName: true, recordId: true, action: true,
        oldValuesJson: true, newValuesJson: true, createdAt: true },
      orderBy: { id: "desc" },
      take: 500,
    });
    const userIds = [...new Set(logs.flatMap((log) => log.userId ? [log.userId] : []))];
    const users = userIds.length ? await prisma.user.findMany({
      where: { id: { in: userIds } }, select: { id: true, fullName: true, username: true },
    }) : [];
    const names = new Map(users.map((user) => [user.id, user]));
    return jsonResponse({
      rows: logs.map((log) => ({ ...log, actor: log.userId ? names.get(log.userId)?.fullName ?? "Former user" : "System" })),
      tables: await prisma.auditLog.groupBy({ by: ["tableName"], orderBy: { tableName: "asc" } }).then((rows) => rows.map((row) => row.tableName)),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2023") {
      return Response.json({ error: "INVALID_FILTER" }, { status: 400 });
    }
    return apiError(error);
  }
}
