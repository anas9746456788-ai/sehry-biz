import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertShopAccess, enforceSlotNumber, requireFinanceAccess } from "@/lib/auth";
import { linkSelect, parsePartner, partnerAudit, partnerScope, partnerSelect } from "@/lib/partners";
import { prisma } from "@/lib/prisma";
import { salesDate, salesId } from "@/lib/sales";
import { jsonResponse } from "@/lib/serialize";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const id = salesId((await params).id), query = new URL(request.url).searchParams, slot = enforceSlotNumber(user, partnerScope(query.get("scope")));
    const from = query.get("from"), to = query.get("to"), shop = query.get("shopId"), type = query.get("type");
    if (shop) await assertShopAccess(user, salesId(shop));
    const fromDate = from ? salesDate(from) : undefined, toDate = to ? salesDate(to) : undefined;
    if (fromDate && toDate && fromDate > toDate) throw new ApiError(400, "INVALID_DATE");
    if (type && !["FIXED_PAYOUT", "VARIABLE_ASSET_RECEIPT"].includes(type)) throw new ApiError(400, "INVALID_TYPE");
    const result = await prisma.$transaction(async (tx) => {
      const [partner, companies, links] = await Promise.all([
        tx.partner.findUnique({ where: { id }, select: partnerSelect }),
        tx.company.findMany({ where: slot ? { companySlot: slot } : {}, select: { id: true, companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } }),
        tx.partnerShopLink.findMany({ where: { partnerId: id, ...(slot ? { shop: { company: { companySlot: slot } } } : {}) }, select: linkSelect, orderBy: { id: "asc" } }),
      ]);
      if (!partner) throw new ApiError(404, "NOT_FOUND");
      const rows = await tx.partnerTransaction.findMany({ where: { partnerId: id, companyId: { in: companies.map((c) => c.id) },
        ...(shop ? { shopId: salesId(shop) } : {}), ...(type ? { txnType: type } : {}),
        ...(fromDate || toDate ? { txnDate: { ...(fromDate ? { gte: fromDate } : {}), ...(toDate ? { lte: toDate } : {}) } } : {}) },
        orderBy: [{ txnDate: "desc" }, { id: "desc" }] });
      const shopIds = [...new Set(rows.map((r) => r.shopId))];
      const shops = await tx.shop.findMany({ where: { id: { in: shopIds } }, select: { id: true, shopCode: true, nameEn: true, nameAr: true } });
      const payout = rows.filter((r) => r.txnType === "FIXED_PAYOUT").reduce((n, r) => n.plus(r.amount), new Prisma.Decimal(0));
      const receipt = rows.filter((r) => r.txnType === "VARIABLE_ASSET_RECEIPT").reduce((n, r) => n.plus(r.amount), new Prisma.Decimal(0));
      const companyTotals = companies.map((company) => ({
        companyId: company.id,
        payout: rows.filter((r) => r.companyId === company.id && r.txnType === "FIXED_PAYOUT").reduce((n, r) => n.plus(r.amount), new Prisma.Decimal(0)).toFixed(2),
        receipt: rows.filter((r) => r.companyId === company.id && r.txnType === "VARIABLE_ASSET_RECEIPT").reduce((n, r) => n.plus(r.amount), new Prisma.Decimal(0)).toFixed(2),
      }));
      const months = new Map<string, Prisma.Decimal>();
      for (const row of rows.filter((r) => r.txnType === "VARIABLE_ASSET_RECEIPT")) {
        const month = row.txnMonth.toISOString().slice(0, 7);
        months.set(month, (months.get(month) ?? new Prisma.Decimal(0)).plus(row.amount));
      }
      return { partner, companies, links, rows, shops, companyTotals, totals: { payout: payout.toFixed(2), receipt: receipt.toFixed(2) },
        trend: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, amount]) => ({ month, amount: amount.toFixed(2) })) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return jsonResponse(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess(), id = salesId((await params).id), input = parsePartner(await readJson(request));
    const partner = await prisma.$transaction(async (tx) => {
      const old = await tx.partner.findUnique({ where: { id }, select: partnerSelect });
      if (!old) throw new ApiError(404, "NOT_FOUND");
      const updated = await tx.partner.update({ where: { id }, data: input, select: partnerSelect });
      await partnerAudit(tx, BigInt(user.id), "partners", id, "UPDATE", updated, old);
      return updated;
    });
    return jsonResponse(partner);
  } catch (error) { return apiError(error); }
}
