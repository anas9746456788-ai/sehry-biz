import { Prisma } from "@prisma/client";
import { ApiError, apiError } from "@/lib/api";
import { parseId } from "@/lib/auth";
import { isOptionalDigits, isSaudiMobile } from "@/lib/input-format";
import { parsePassportAddress } from "@/lib/passport-address";

export const employmentStatuses = ["ACTIVE", "ON_LEAVE", "SUSPENDED", "RESIGNED", "TERMINATED", "INACTIVE"] as const;
export const employeeSelect = {
  id: true, empCode: true, shopId: true, nameEn: true, nameAr: true, nationalityId: true,
  jobPositionId: true, departmentId: true, email: true, phoneCode: true, phone: true,
  passportAddress: true, passportZipCode: true, photoUrl: true, nationalIdNo: true, saudiIdImgUrl: true,
  saudiIdExp: true, baladiyaImgUrl: true, baladiyaExp: true, passportNo: true, passportImgUrl: true,
  passportExp: true, bankId: true, bankIban: true, paymentMethod: true, contractType: true,
  isExternal: true, extEmployerName: true, extEmployerPhone: true, careOfDetails: true, careOfPhone: true,
  approvalStatus: true, employmentStatus: true, createdAt: true,
  joiningDate: true, isSaudiNational: true, gosiWageOverride: true, gosiExcluded: true, bankShortCode: true,
  shop: { select: { shopCode: true, nameEn: true, nameAr: true, company: { select: { companySlot: true, nameEn: true, nameAr: true, vatTrn: true, crNumber: true, logoUrl: true } } } },
} satisfies Prisma.EmployeeSelect;

export type EmployeeRecord = Prisma.EmployeeGetPayload<{ select: typeof employeeSelect }>;

export function hasPositiveBasicSalary(value: unknown): boolean {
  if (typeof value !== "string" && typeof value !== "number" && !Prisma.Decimal.isDecimal(value)) return false;
  const amount = String(value);
  return /^\d{1,13}(?:\.\d{1,2})?$/.test(amount) && new Prisma.Decimal(amount).greaterThan(0);
}

export function validEmployeeIban(iban: string): boolean {
  if (!/^SA\d{2}[A-Z0-9]{20}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const digits = char >= "A" && char <= "Z" ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

const managerRestrictedFields = new Set([
  "basicSalary", "housingAllowance", "transportAllowance", "otherAllowances", "grossSalary",
  "bank", "bankId", "bankIban", "bankShortCode", "paymentMethod", "gosiApplicable", "gosiWageOverride",
  "gosiExcluded", "isSaudiNational", "joiningDate", "approvalStatus", "employmentStatus",
]);

export function assertManagerEmployeeInput(body: unknown): void {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  if (Object.keys(body).some((key) => managerRestrictedFields.has(key))) throw new ApiError(403, "ACCESS_DENIED");
}

export function managerEmployeeResult<T extends object>(employee: T) {
  return Object.fromEntries(Object.entries(employee).filter(([key]) => !managerRestrictedFields.has(key) || key === "approvalStatus" || key === "employmentStatus"));
}

export const employeeDossierSelect = {
  ...employeeSelect,
  rejectionReason: true, submittedBy: true, approvedBy: true, approvedAt: true,
  nationality: { select: { nameEn: true, nameAr: true } },
  jobPosition: { select: { nameEn: true, nameAr: true } },
  department: { select: { nameEn: true, nameAr: true } },
  bank: { select: { nameEn: true, nameAr: true } },
} satisfies Prisma.EmployeeSelect;

export const salarySelect = {
  basicSalary: true, housingAllowance: true, transportAllowance: true, otherAllowances: true, gosiApplicable: true,
} satisfies Prisma.EmployeeSelect;

export const adminDossierSelect = { ...employeeDossierSelect, ...salarySelect } satisfies Prisma.EmployeeSelect;
export type EmployeeDossierRecord = Prisma.EmployeeGetPayload<{ select: typeof employeeDossierSelect }>;
export type AdminDossierRecord = Prisma.EmployeeGetPayload<{ select: typeof adminDossierSelect }>;

export function parseEmployeeInput(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const data = body as Record<string, unknown>;
  function text(key: string, max: number, required = false): string | null {
    const value = data[key];
    if (value === undefined || value === null || value === "") {
      if (required) throw new ApiError(400, "INVALID_INPUT");
      return null;
    }
    if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) throw new ApiError(400, "INVALID_INPUT");
    return value.trim() || null;
  }
  function id(key: string, required = false): bigint | null {
    const value = text(key, 19, required);
    if (!value) return null;
    const parsed = parseId(value);
    if (!parsed) throw new ApiError(400, "INVALID_REFERENCE");
    return parsed;
  }
  function date(key: string): Date | null {
    const value = text(key, 10);
    if (!value) return null;
    const result = new Date(`${value}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(result.getTime()) || result.toISOString().slice(0, 10) !== value) throw new ApiError(400, "INVALID_DATE");
    return result;
  }
  const iban = text("bankIban", 34)?.replace(/\s/g, "").toUpperCase() ?? null;
  if (iban && !validEmployeeIban(iban)) throw new ApiError(400, "INVALID_IBAN");
  if (typeof data.isExternal !== "boolean") throw new ApiError(400, "INVALID_INPUT");
  const shopId = id("shopId", true), nationalityId = id("nationalityId", true), jobPositionId = id("jobPositionId", true);
  if (!shopId || !nationalityId || !jobPositionId) throw new ApiError(400, "INVALID_REFERENCE");
  const phone = text("phone", 25, true)!;
  const nationalIdNo = text("nationalIdNo", 20);
  const extEmployerPhone = data.isExternal ? text("extEmployerPhone", 30, true) : null;
  const careOfPhone = data.isExternal ? text("careOfPhone", 30) : null;
  const passportAddress = text("passportAddress", 5000), passportZipCode = text("passportZipCode", 20);
  if (!isSaudiMobile(phone) || (extEmployerPhone && !isSaudiMobile(extEmployerPhone)) ||
      (careOfPhone && !isSaudiMobile(careOfPhone))) throw new ApiError(400, "INVALID_PHONE");
  if (nationalIdNo && !isSaudiMobile(nationalIdNo)) throw new ApiError(400, "INVALID_IQAMA");
  const isSaudiNational = typeof data.isSaudiNational === "boolean" ? data.isSaudiNational : false;
  const gosiExcluded = typeof data.gosiExcluded === "boolean" ? data.gosiExcluded : false;
  let gosiWageOverride: Prisma.Decimal | null = null;
  if (data.gosiWageOverride !== undefined && data.gosiWageOverride !== null && data.gosiWageOverride !== "") {
    if (typeof data.gosiWageOverride !== "string" && typeof data.gosiWageOverride !== "number") throw new ApiError(400, "INVALID_GOSI_WAGE");
    try { gosiWageOverride = new Prisma.Decimal(data.gosiWageOverride); }
    catch { throw new ApiError(400, "INVALID_GOSI_WAGE"); }
    if (gosiWageOverride.isNegative()) throw new ApiError(400, "INVALID_GOSI_WAGE");
  }
  const bankShortCode = typeof data.bankShortCode === "string" && data.bankShortCode.trim()
    ? data.bankShortCode.trim().toUpperCase().slice(0,20) : null;
  const emergencyPhone = parsePassportAddress(passportAddress).emergencyPhone;
  if (!isOptionalDigits(emergencyPhone || null, 15) || !isOptionalDigits(passportZipCode, 20)) throw new ApiError(400, "INVALID_DIGITS");
  return {
    shopId, nationalityId, jobPositionId, departmentId: id("departmentId"), bankId: id("bankId"),
    nameEn: text("nameEn", 200, true)!, nameAr: text("nameAr", 200, true)!,
    email: text("email", 150), phoneCode: text("phoneCode", 10, true)!, phone,
    passportAddress, passportZipCode,
    nationalIdNo, saudiIdExp: date("saudiIdExp"), baladiyaExp: date("baladiyaExp"),
    passportNo: text("passportNo", 30), passportExp: date("passportExp"), bankIban: iban,
    paymentMethod: text("paymentMethod", 20, true)!, contractType: text("contractType", 20, true)!,
    isExternal: data.isExternal,
    extEmployerName: data.isExternal ? text("extEmployerName", 200, true) : null,
    extEmployerPhone,
    careOfDetails: data.isExternal ? text("careOfDetails", 250) : null, careOfPhone,
    joiningDate: date("joiningDate"), isSaudiNational, gosiWageOverride, gosiExcluded, bankShortCode,
  };
}

export async function assertEmployeeShop(tx: Prisma.TransactionClient, shopId: bigint, userId: bigint, manager: boolean) {
  if (manager) {
    const assignment = await tx.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM "user_shop_assignments" WHERE "shop_id" = ${shopId} AND "user_id" = ${userId} FOR KEY SHARE
    `;
    if (!assignment.length) throw new ApiError(403, "ACCESS_DENIED");
  }
  const shop = await tx.shop.findUnique({ where: { id: shopId }, select: {
    id: true, userAssignments: { where: { userId }, select: { id: true } },
  } });
  if (!shop) throw new ApiError(400, "INVALID_REFERENCE");
  if (manager && !shop.userAssignments.length) throw new ApiError(403, "ACCESS_DENIED");
}

export async function nextEmployeeCode(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`LOCK TABLE "employees" IN SHARE ROW EXCLUSIVE MODE`;
  return previewEmployeeCode(tx);
}

export async function previewEmployeeCode(tx: Prisma.TransactionClient) {
  const rows = await tx.$queryRaw<{ max_code: string }[]>`
    SELECT COALESCE(MAX(SUBSTRING("emp_code" FROM 5)::bigint), 0)::text AS max_code
    FROM "employees" WHERE "emp_code" ~ '^EMP-[0-9]{4,16}$'
  `;
  const next = BigInt(rows[0].max_code) + BigInt(1);
  if (next > BigInt("9999999999999999")) throw new ApiError(409, "EMP_CODE_EXHAUSTED");
  return `EMP-${next.toString().padStart(4, "0")}`;
}

export function employeeError(error: unknown): Response {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return Response.json({ error: "DUPLICATE_EMPLOYEE", message: { en: "Employee code or national ID already exists.", ar: "رمز الموظف أو رقم الهوية مستخدم بالفعل." } }, { status: 409 });
    if (error.code === "P2003") return Response.json({ error: "INVALID_REFERENCE" }, { status: 400 });
  }
  return apiError(error);
}
