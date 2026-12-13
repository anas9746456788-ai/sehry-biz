import { connection } from "next/server";
import { assertSameOrigin, readJson } from "@/lib/api";
import { requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { parseSupplier, supplierError } from "@/lib/suppliers";

export async function GET() {
  await connection();
  try {
    await requireFinanceAccess();
    const suppliers = await prisma.supplier.findMany({ orderBy: [{ nameEn: "asc" }, { id: "asc" }] });
    return jsonResponse(suppliers, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return supplierError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    await requireFinanceAccess();
    const supplier = await prisma.supplier.create({ data: parseSupplier(await readJson(request)) });
    return jsonResponse(supplier, { status: 201 });
  } catch (error) { return supplierError(error); }
}
