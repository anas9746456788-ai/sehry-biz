import { connection } from "next/server";
import { assertSameOrigin, readJson } from "@/lib/api";
import { requireAuth, requireFinanceAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { parseSupplier, supplierError } from "@/lib/suppliers";

export async function GET() {
  await connection();
  try {
    const user = await requireAuth();
    if (user.role === "SHOP_MANAGER") {
      return jsonResponse(await prisma.supplier.findMany({
        where: { status: "ACTIVE" }, select: { id: true, nameEn: true, nameAr: true, vatTrn: true }, orderBy: { nameEn: "asc" },
      }), { headers: { "Cache-Control": "no-store" } });
    }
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
