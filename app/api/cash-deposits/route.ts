import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertShopAccess, enforceCompanyId, getAuthorizedShopIds, isFinanceRole, requireAuth, scopedCompanyId } from "@/lib/auth";
import { cashControlSummary, depositSelect, depositWhere, managerDeposit, parseDeposit, parseDepositFilters, submitDeposit } from "@/lib/cash-control";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { readUploadForm, removeImage, saveImage } from "@/lib/storage";
import { assertPeriodOpen } from "@/lib/fiscal-period";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireAuth();
    if (user.role === "SHOP_MANAGER") {
      const ids = await getAuthorizedShopIds(BigInt(user.id));
      const rows = await prisma.cashDeposit.findMany({
        where: { shopId: { in: ids }, shop: { userAssignments: { some: { userId: BigInt(user.id) } } } },
        select: depositSelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 5,
      });
      return jsonResponse({ rows: rows.map(managerDeposit) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (!isFinanceRole(user.role)) throw new ApiError(403, "ACCESS_DENIED");
    const filters = parseDepositFilters(new URL(request.url).searchParams);
    filters.companyId = enforceCompanyId(user, filters.companyId);
    await assertShopAccess(user, filters.shopId);
    const scoped = scopedCompanyId(user);
    const result = await prisma.$transaction(async (tx) => {
      const [deposits, summary, companies, shops] = await Promise.all([
        tx.cashDeposit.findMany({ where: depositWhere(filters), select: depositSelect, orderBy: [{ depositDate: "desc" }, { id: "desc" }], take: 500 }),
        cashControlSummary(tx, filters.companyId),
        tx.company.findMany({ where: scoped === null ? {} : { id: scoped }, select: { id: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true }, orderBy: { companySlot: "asc" } }),
        tx.shop.findMany({ where: { companyId: filters.companyId }, select: { id: true, companyId: true, shopCode: true, nameEn: true, nameAr: true, status: true }, orderBy: { shopCode: "asc" } }),
      ]);
      return { deposits, summary, companies, shops };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return jsonResponse(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  let url: string | null = null;
  try {
    assertSameOrigin(request);
    const user = await requireAuth();
    const manager = user.role === "SHOP_MANAGER";
    if (!manager && !isFinanceRole(user.role)) throw new ApiError(403, "ACCESS_DENIED");
    let body: unknown, file: File | null = null;
    if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
      const form = await readUploadForm(request), payload = form.get("payload"), upload = form.get("file");
      if (typeof payload !== "string" || form.getAll("file").length > 1 || (upload !== null && !(upload instanceof File))) throw new ApiError(400, "INVALID_UPLOAD");
      try { body = JSON.parse(payload); }
      catch (error) { if (error instanceof SyntaxError) throw new ApiError(400, "INVALID_JSON"); throw error; }
      file = upload;
    } else body = await readJson(request);
    const input = parseDeposit(body);
    if (manager && !(await getAuthorizedShopIds(BigInt(user.id))).includes(input.shopId)) throw new ApiError(403, "ACCESS_DENIED");
    if (manager && input.verifyNow) throw new ApiError(403, "ACCESS_DENIED");
    await assertShopAccess(user, input.shopId);
    if (file) url = await saveImage(file, "deposits", 250 * 1024);
    const slip = url;
    const row = await prisma.$transaction(async (tx) => {
      const shop = await tx.shop.findUniqueOrThrow({ where: { id: input.shopId }, select: { companyId: true } });
      await assertPeriodOpen(tx, shop.companyId, input.depositDate);
      return submitDeposit(tx, input, { id: BigInt(user.id), manager }, slip);
    }, { timeout: 20000 });
    url = null;
    return jsonResponse(manager ? managerDeposit(row) : row, { status: 201 });
  } catch (error) {
    if (url) { try { await removeImage(url); } catch (cleanupError) { console.error("Could not remove failed deposit slip:", cleanupError); } }
    return apiError(error);
  }
}
