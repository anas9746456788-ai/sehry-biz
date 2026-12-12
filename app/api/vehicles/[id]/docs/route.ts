import { ApiError, assertSameOrigin, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { readUploadForm, removeImage, saveVehicleDocument } from "@/lib/storage";
import { transferId } from "@/lib/transfers";
import { vehicleError, vehicleResult, vehicleSelect } from "@/lib/vehicles";

const fields = ["istimaraDocUrl", "tameenDocUrl", "fahasDocUrl", "operatingCardDocUrl"] as const;
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  let url: string | undefined;
  try {
    assertSameOrigin(request);
    const user = await requireAdmin(), id = transferId((await context.params).id), form = await readUploadForm(request);
    const field = form.get("field"), file = form.get("file");
    if (typeof field !== "string" || !fields.some((item) => item === field) || !(file instanceof File) || form.getAll("file").length !== 1) throw new ApiError(400, "INVALID_UPLOAD");
    if (!await prisma.vehicle.findUnique({ where: { id }, select: { id: true } })) throw new ApiError(404, "NOT_FOUND");
    url = await saveVehicleDocument(file);
    const savedUrl = url;
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM vehicles WHERE id = ${id} FOR UPDATE`;
      const old = await tx.vehicle.findUnique({ where: { id }, select: vehicleSelect });
      if (!old) throw new ApiError(404, "NOT_FOUND");
      const vehicle = await tx.vehicle.update({ where: { id }, data: { [field]: savedUrl }, select: vehicleSelect });
      await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "vehicles", recordId: id, action: "VEHICLE_DOC_UPDATED",
        oldValuesJson: { [field]: old[field as typeof fields[number]] }, newValuesJson: { [field]: savedUrl } } });
      return vehicle;
    });
    url = undefined;
    return jsonResponse(vehicleResult(result));
  } catch (error) {
    if (url) { try { await removeImage(url); } catch (cleanupError) { console.error("Could not remove failed vehicle upload:", cleanupError); } }
    return vehicleError(error);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
    try {
      assertSameOrigin(request);
      const user = await requireAdmin(), id = transferId((await context.params).id), body = await readJson(request);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
      const field = (body as Record<string, unknown>).field;
      if (typeof field !== "string" || !fields.some((item) => item === field)) throw new ApiError(400, "INVALID_INPUT");
      const result = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM vehicles WHERE id = ${id} FOR UPDATE`;
        const old = await tx.vehicle.findUnique({ where: { id }, select: vehicleSelect });
        if (!old) throw new ApiError(404, "NOT_FOUND");
        const vehicle = await tx.vehicle.update({ where: { id }, data: { [field]: null }, select: vehicleSelect });
        await tx.auditLog.create({ data: { userId: BigInt(user.id), tableName: "vehicles", recordId: id, action: "VEHICLE_DOC_REMOVED",
          oldValuesJson: { [field]: old[field as typeof fields[number]] }, newValuesJson: { [field]: null } } });
        return vehicle;
      });
      return jsonResponse(vehicleResult(result));
    } catch (error) { return vehicleError(error); }
}
