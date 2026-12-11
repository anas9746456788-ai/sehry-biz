import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { companyError, companySelect, parseCompanyInput } from "@/lib/companies";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";

type Context = { params: Promise<{ id: string }> };

async function getId(context: Context): Promise<bigint> {
  const id = parseId((await context.params).id);
  if (!id) throw new ApiError(400, "INVALID_ID");
  return id;
}

export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    await requireAdmin();
    const company = await prisma.company.findUnique({ where: { id: await getId(context) }, select: companySelect });
    if (!company) throw new ApiError(404, "NOT_FOUND");
    return jsonResponse(company, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return companyError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    await requireAdmin();
    const id = await getId(context);
    const input = parseCompanyInput(await readJson(request));
    const existing = await prisma.company.findUnique({ where: { id }, select: { companySlot: true } });
    if (!existing) throw new ApiError(404, "NOT_FOUND");
    if (existing.companySlot !== input.companySlot) throw new ApiError(400, "INVALID_SLOT");
    const company = await prisma.company.update({ where: { id }, data: input, select: companySelect });
    return jsonResponse(company);
  } catch (error) {
    return companyError(error);
  }
}
