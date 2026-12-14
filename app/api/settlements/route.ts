import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertShopAccess, enforceCompanyId, requireFinanceAccess, scopedCompanyId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { parseSettlement, parseSettlementFilters, recordSettlement, reversedChannelSaleIds, settlementQueueSelect, settlementSelect, settlementSummary } from "@/lib/settlements";
import { readUploadForm, removeImage, saveImage } from "@/lib/storage";
import { assertPeriodOpen } from "@/lib/fiscal-period";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const f = parseSettlementFilters(new URL(request.url).searchParams);
    f.companyId = enforceCompanyId(user, f.companyId);
    await assertShopAccess(user, f.shopId);
    const scoped = scopedCompanyId(user);
    const date = f.from || f.to ? { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } : undefined;
    const result = await prisma.$transaction(async (tx) => {
      const reversedSaleIds = await reversedChannelSaleIds(tx, f.companyId);
      const [queue, settlements, summary, companies, shops, channels] = await Promise.all([
        tx.dailySaleChannelBreakdown.findMany({ where: {
          ...(f.salesChannelId ? { salesChannelId: f.salesChannelId } : {}), settlementStatus: f.status,
          dailySale: { isLocked: true, companyId: f.companyId, shopId: f.shopId, saleDate: date, id: { notIn: reversedSaleIds } },
        }, select: settlementQueueSelect, orderBy: [{ dailySale: { saleDate: "desc" } }, { id: "desc" }] }),
        tx.channelSettlement.findMany({ where: { companyId: f.companyId, shopId: f.shopId, salesChannelId: f.salesChannelId,
          settlementDate: date }, select: settlementSelect, orderBy: [{ settlementDate: "desc" }, { id: "desc" }] }),
        settlementSummary(tx, f.companyId),
        tx.company.findMany({ where: scoped === null ? {} : { id: scoped }, select: { id: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true }, orderBy: { companySlot: "asc" } }),
        tx.shop.findMany({ where: { companyId: f.companyId }, select: { id: true, companyId: true, shopCode: true, nameEn: true, nameAr: true }, orderBy: { shopCode: "asc" } }),
        tx.salesChannel.findMany({ where: { companyId: f.companyId }, select: { id: true, companyId: true, nameEn: true, nameAr: true, channelType: true }, orderBy: { nameEn: "asc" } }),
      ]);
      return { queue, settlements, summary, companies, shops, channels };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return jsonResponse(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  let url: string | null = null;
  try {
    const user = await requireFinanceAccess();
    assertSameOrigin(request);
    let body: unknown, file: File | null = null;
    if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
      const form = await readUploadForm(request), payload = form.get("payload"), upload = form.get("file");
      if (typeof payload !== "string" || form.getAll("file").length > 1 || (upload !== null && !(upload instanceof File))) throw new ApiError(400, "INVALID_UPLOAD");
      try { body = JSON.parse(payload); }
      catch (error) { if (error instanceof SyntaxError) throw new ApiError(400, "INVALID_JSON"); throw error; }
      file = upload;
    } else body = await readJson(request);
    const input = parseSettlement(body);
    enforceCompanyId(user, input.companyId);
    if (file) url = await saveImage(file, "settlements", 250 * 1024);
    const slip = url;
    const row = await prisma.$transaction(async (tx) => {
      await assertPeriodOpen(tx, input.companyId, input.settlementDate);
      return recordSettlement(tx, input, BigInt(user.id), slip);
    }, { timeout: 20000 });
    url = null;
    return jsonResponse(row, { status: 201 });
  } catch (error) {
    if (url) { try { await removeImage(url); } catch (cleanupError) { console.error("Could not remove failed settlement slip:", cleanupError); } }
    return apiError(error);
  }
}
