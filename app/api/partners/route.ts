import { connection } from "next/server";
import { apiError, assertSameOrigin, readJson } from "@/lib/api";
import { enforceSlotNumber, requireFinanceAccess, visibleCompanies } from "@/lib/auth";
import { nextPartnerCode, parsePartner, partnerAudit, partnerScope, partnerSelect } from "@/lib/partners";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const slot = enforceSlotNumber(user, partnerScope(new URL(request.url).searchParams.get("scope")));
    const [partners, companies, shops, banks] = await prisma.$transaction([
      prisma.partner.findMany({ where: slot ? { shopLinks: { some: { shop: { company: { companySlot: slot } } } } } : {},
        select: partnerSelect, orderBy: [{ partnerCode: "asc" }] }),
      prisma.company.findMany({ select: { id: true, companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true }, orderBy: { companySlot: "asc" } }),
      prisma.shop.findMany({ where: slot ? { company: { companySlot: slot } } : {}, select: { id: true, shopCode: true, nameEn: true, nameAr: true, companyId: true, settlementType: true, status: true }, orderBy: { shopCode: "asc" } }),
      prisma.bank.findMany({ select: { id: true, nameEn: true, nameAr: true }, orderBy: { nameEn: "asc" } }),
    ]);
    return jsonResponse({ partners, companies: visibleCompanies(user, companies), shops, banks }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess(), input = parsePartner(await readJson(request));
    const partner = await prisma.$transaction(async (tx) => {
      const partnerCode = await nextPartnerCode(tx);
      const created = await tx.partner.create({ data: { ...input, partnerCode }, select: partnerSelect });
      await partnerAudit(tx, BigInt(user.id), "partners", created.id, "CREATE", created);
      return created;
    });
    return jsonResponse(partner, { status: 201 });
  } catch (error) { return apiError(error); }
}
