import { connection } from "next/server";
import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse, serializeForJson } from "@/lib/serialize";
import { transferId } from "@/lib/transfers";
import { parseVehicleInput, validateVehicleReferences, vehicleError, vehicleResult, vehicleSelect } from "@/lib/vehicles";

type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    await requireAdmin();
    const vehicle = await prisma.vehicle.findUnique({ where: { id: transferId((await context.params).id) }, select: vehicleSelect });
    if (!vehicle) throw new ApiError(404, "NOT_FOUND");
    return jsonResponse(vehicleResult(vehicle), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return vehicleError(error); }
}
export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const user = await requireAdmin(), id = transferId((await context.params).id), patch = await readJson(request);
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new ApiError(400, "INVALID_INPUT");
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM vehicles WHERE id = ${id} FOR UPDATE`;
      const current = await tx.vehicle.findUnique({ where: { id }, select: vehicleSelect });
      if (!current) throw new ApiError(404, "NOT_FOUND");
      const old = serializeForJson(current);
      const input = parseVehicleInput({ ...old, istimaraExp: old.istimaraExp?.slice(0, 10), tameenExp: old.tameenExp?.slice(0, 10),
        fahasExp: old.fahasExp?.slice(0, 10), operatingCardExp: old.operatingCardExp?.slice(0, 10), ...patch });
      await validateVehicleReferences(tx, input);
      const vehicle = await tx.vehicle.update({ where: { id }, data: input, select: vehicleSelect });
      const snapshot = (v: typeof current) => ({ companyId: v.companyId.toString(), shopId: v.shopId?.toString() ?? null,
        driverEmpId: v.driverEmpId?.toString() ?? null, numberPlateEn: v.numberPlateEn, numberPlateAr: v.numberPlateAr, status: v.status,
        istimaraExp: v.istimaraExp?.toISOString() ?? null, tameenExp: v.tameenExp?.toISOString() ?? null,
        fahasExp: v.fahasExp?.toISOString() ?? null, operatingCardExp: v.operatingCardExp?.toISOString() ?? null });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "vehicles", recordId: id, action: "VEHICLE_UPDATED",
        oldValuesJson: snapshot(current), newValuesJson: snapshot(vehicle) } });
      return vehicle;
    });
    return jsonResponse(vehicleResult(result));
  } catch (error) { return vehicleError(error); }
}
