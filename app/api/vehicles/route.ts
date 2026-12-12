import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { parseId, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { nextVehicleCode, parseVehicleInput, validateVehicleReferences, vehicleError, vehicleResult, vehicleSelect } from "@/lib/vehicles";

export async function GET(request: Request) {
  await connection();
  try {
    await requireAdmin();
    const query = new URL(request.url).searchParams;
    const slot = query.get("scope") || "all", shop = query.get("shopId") || "", status = query.get("status") || "", search = (query.get("search") || "").trim();
    const shopId = shop ? parseId(shop) : null;
    if (!["all", "slot1", "slot2"].includes(slot) || (shop && !shopId) ||
      (status && !["ACTIVE", "MAINTENANCE", "INACTIVE"].includes(status)) || search.length > 200) throw new ApiError(400, "INVALID_FILTER");
    const rows = await prisma.vehicle.findMany({ where: {
      ...(slot === "all" ? {} : { company: { companySlot: slot === "slot1" ? 1 : 2 } }), ...(shopId ? { shopId } : {}),
      ...(status ? { status } : {}), ...(search ? { OR: ["vehicleCode", "numberPlateEn", "numberPlateAr"].map((key) =>
        ({ [key]: { contains: search, mode: "insensitive" } })) } : {}),
    }, select: vehicleSelect, orderBy: { id: "desc" } });
    return jsonResponse(rows.map(vehicleResult), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return vehicleError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin(), input = parseVehicleInput(await readJson(request));
    const result = await prisma.$transaction(async (tx) => {
      const vehicleCode = await nextVehicleCode(tx);
      await validateVehicleReferences(tx, input);
      const vehicle = await tx.vehicle.create({ data: { ...input, vehicleCode }, select: vehicleSelect });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "vehicles", recordId: vehicle.id, action: "VEHICLE_CREATED",
        newValuesJson: { vehicleCode, companyId: vehicle.companyId.toString(), shopId: vehicle.shopId?.toString() ?? null,
          driverEmpId: vehicle.driverEmpId?.toString() ?? null, numberPlateEn: vehicle.numberPlateEn, numberPlateAr: vehicle.numberPlateAr, status: vehicle.status } } });
      return vehicle;
    });
    return jsonResponse(vehicleResult(result), { status: 201 });
  } catch (error) { return vehicleError(error); }
}
