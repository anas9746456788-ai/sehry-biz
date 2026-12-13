import { Prisma } from "@prisma/client";
import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin, requireFinanceAccess, visibleCompanies } from "@/lib/auth";
import { companyError, companySelect, parseCompanyInput } from "@/lib/companies";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

export async function GET() {
  await connection();
  try {
    const user = await requireFinanceAccess();
    const companies = await prisma.company.findMany({ select: companySelect, orderBy: { companySlot: "asc" } });
    if (companies.length > 2 || companies.some((company) => company.companySlot !== 1 && company.companySlot !== 2)) {
      throw new ApiError(409, "INVALID_COMPANY_CONFIGURATION");
    }
    return jsonResponse(visibleCompanies(user, companies), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return companyError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    await requireAdmin();
    const input = parseCompanyInput(await readJson(request));
    const company = await prisma.$transaction(async (tx) => {
      if (await tx.company.count() >= 2) throw new ApiError(409, "COMPANY_LIMIT");
      if (await tx.company.findUnique({ where: { companySlot: input.companySlot }, select: { id: true } })) {
        throw new ApiError(409, "DUPLICATE_SLOT");
      }
      return tx.company.create({ data: input, select: companySelect });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return jsonResponse(company, { status: 201 });
  } catch (error) {
    return companyError(error);
  }
}
