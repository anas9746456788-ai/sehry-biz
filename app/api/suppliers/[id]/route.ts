import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireAdmin, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { parseSupplier, supplierError } from "@/lib/suppliers";

type Context = { params: Promise<{ id: string }> };
async function supplierId(context: Context) {
  const id = parseId((await context.params).id);
  if (!id) throw new ApiError(400, "INVALID_REFERENCE");
  return id;
}

export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    await requireFinanceAccess();
    const supplier = await prisma.supplier.findUnique({ where: { id: await supplierId(context) } });
    if (!supplier) throw new ApiError(404, "NOT_FOUND");
    return jsonResponse(supplier, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return supplierError(error); }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    await requireFinanceAccess();
    const id = await supplierId(context);
    return jsonResponse(await prisma.supplier.update({ where: { id }, data: parseSupplier(await readJson(request)) }));
  } catch (error) { return supplierError(error); }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    await requireAdmin();
    await prisma.supplier.delete({ where: { id: await supplierId(context) } });
    return new Response(null, { status: 204 });
  } catch (error) { return supplierError(error); }
}
