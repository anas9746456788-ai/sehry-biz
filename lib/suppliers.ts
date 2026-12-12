import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";
import { isSaudiMobile } from "@/lib/input-format";

export function parseSupplier(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const value = body as Record<string, unknown>;
  function text(key: string, max: number, required = false) {
    const raw = value[key];
    if (raw !== undefined && raw !== null && typeof raw !== "string") throw new ApiError(400, "INVALID_INPUT");
    const result = typeof raw === "string" ? raw.trim() : "";
    if ((required && !result) || result.length > max) throw new ApiError(400, "INVALID_INPUT");
    return result;
  }
  const nameEn = text("nameEn", 200, true), nameAr = text("nameAr", 200);
  const vatTrn = text("vatTrn", 15, true), phone = text("phone", 30);
  const email = text("email", 150), address = text("address", 2000);
  if (!/^\d{15}$/.test(vatTrn)) throw new ApiError(400, "INVALID_VAT");
  if (phone && !isSaudiMobile(phone)) throw new ApiError(400, "INVALID_PHONE");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "INVALID_INPUT");
  const creditDays = value.creditDays ?? 0;
  if (typeof creditDays !== "number" || !Number.isInteger(creditDays) || creditDays < 0 || creditDays > 3650) throw new ApiError(400, "INVALID_INPUT");
  const status = value.status ?? "ACTIVE";
  if (status !== "ACTIVE" && status !== "INACTIVE") throw new ApiError(400, "INVALID_INPUT");
  return { nameEn, nameAr: nameAr || null, vatTrn, phone: phone || null, email: email || null, address: address || null, creditDays, status };
}

export function supplierError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return Response.json({ error: "DUPLICATE_VAT" }, { status: 409 });
    if (error.code === "P2003") return Response.json({ error: "SUPPLIER_IN_USE" }, { status: 409 });
  }
  return apiError(error);
}
