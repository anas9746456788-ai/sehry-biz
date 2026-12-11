import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";

export const companySelect = {
  id: true, companySlot: true, companyCode: true, nameEn: true, nameAr: true,
  vatTrn: true, crNumber: true, mhrsdFileNo: true, gosiRegNo: true, logoUrl: true,
  nationalAddressEn: true, nationalAddressAr: true, status: true, createdAt: true,
} satisfies Prisma.CompanySelect;

export type CompanyRecord = Prisma.CompanyGetPayload<{ select: typeof companySelect }>;

export type CompanyInput = {
  companySlot: 1 | 2;
  companyCode: string;
  nameEn: string;
  nameAr: string;
  vatTrn: string;
  crNumber: string;
  mhrsdFileNo: string | null;
  gosiRegNo: string | null;
  nationalAddressEn: string | null;
  nationalAddressAr: string | null;
  status: "ACTIVE" | "INACTIVE";
};

export function parseCompanyInput(body: unknown): CompanyInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const value = body as Record<string, unknown>;
  function required(key: string, max: number): string {
    const field = value[key];
    if (typeof field !== "string" || !field.trim() || field.trim().length > max) {
      throw new ApiError(400, "INVALID_INPUT");
    }
    return field.trim();
  }
  function optional(key: string, max?: number): string | null {
    const field = value[key];
    if (field === undefined || field === null || field === "") return null;
    if (typeof field !== "string" || (max && field.trim().length > max)) {
      throw new ApiError(400, "INVALID_INPUT");
    }
    return field.trim() || null;
  }
  if (value.companySlot !== 1 && value.companySlot !== 2) throw new ApiError(400, "INVALID_SLOT");
  const vatTrn = required("vatTrn", 15);
  if (!/^[0-9]{15}$/.test(vatTrn)) throw new ApiError(400, "INVALID_VAT");
  if (value.status !== "ACTIVE" && value.status !== "INACTIVE") throw new ApiError(400, "INVALID_INPUT");
  return {
    companySlot: value.companySlot,
    companyCode: required("companyCode", 20),
    nameEn: required("nameEn", 200),
    nameAr: required("nameAr", 200),
    vatTrn,
    crNumber: required("crNumber", 30),
    mhrsdFileNo: optional("mhrsdFileNo", 50),
    gosiRegNo: optional("gosiRegNo", 50),
    nationalAddressEn: optional("nationalAddressEn", 1000),
    nationalAddressAr: optional("nationalAddressAr", 1000),
    status: value.status,
  };
}

export function companyError(error: unknown): Response {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return Response.json({ error: "DUPLICATE_COMPANY" }, { status: 409 });
  }
  return apiError(error);
}
