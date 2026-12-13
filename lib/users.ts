import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { parseId, validPassword } from "@/lib/auth";

export const userSelect = {
  id: true,
  empId: true,
  username: true,
  fullName: true,
  preferredLang: true,
  isActive: true,
  createdAt: true,
  lastLoginAt: true,
  allowedCompanyId: true,
  role: { select: { roleCode: true } },
  shopAssignments: {
    select: { shopId: true },
    orderBy: { shopId: "asc" },
  },
} satisfies Prisma.UserSelect;

export type UserRecord = Prisma.UserGetPayload<{ select: typeof userSelect }>;

export type UserInput = {
  username: string;
  fullName: string;
  password?: string;
  role: "FULL_ACCESS_ADMIN" | "ACCOUNTANT" | "SHOP_MANAGER";
  preferredLang: "en" | "ar";
  isActive: boolean;
  shopIds: bigint[];
  employeeId?: bigint;
  allowedCompanyId: bigint | null;
};

export function parseUserInput(body: unknown, creating: boolean): UserInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
  const data = body as Record<string, unknown>;
  if (typeof data.username !== "string" || !data.username.trim() || data.username.trim().length > 100 ||
      typeof data.fullName !== "string" || !data.fullName.trim() || data.fullName.trim().length > 150 ||
      (data.role !== "FULL_ACCESS_ADMIN" && data.role !== "ACCOUNTANT" && data.role !== "SHOP_MANAGER") ||
      (data.preferredLang !== "en" && data.preferredLang !== "ar") ||
      (typeof data.isActive !== "boolean" && !(creating && data.isActive === undefined)) || !Array.isArray(data.shopIds) ||
      (creating && typeof data.password !== "string") ||
      (data.password !== undefined && data.password !== "" &&
        (typeof data.password !== "string" || !validPassword(data.password)))) {
    throw new ApiError(400, "INVALID_INPUT");
  }
  if (creating && (typeof data.password !== "string" || !validPassword(data.password))) {
    throw new ApiError(400, "INVALID_INPUT");
  }
  const employeeId = data.employeeId === undefined || data.employeeId === "" ? undefined
    : typeof data.employeeId === "string" ? parseId(data.employeeId) : null;
  if (employeeId === null || (employeeId && data.role !== "SHOP_MANAGER")) {
    throw new ApiError(400, "INVALID_EMPLOYEE");
  }
  const shopIds = data.shopIds.map((id: unknown) => typeof id === "string" ? parseId(id) : null);
  if (shopIds.some((id) => id === null) ||
      new Set(data.shopIds).size !== data.shopIds.length ||
      (data.role !== "SHOP_MANAGER" && shopIds.length > 0)) {
    throw new ApiError(400, "INVALID_SHOPS");
  }
  const allowedCompanyId = data.role !== "ACCOUNTANT" || data.allowedCompanyId === undefined || data.allowedCompanyId === null || data.allowedCompanyId === ""
    ? null : typeof data.allowedCompanyId === "string" ? parseId(data.allowedCompanyId) ?? undefined : undefined;
  if (allowedCompanyId === undefined) throw new ApiError(400, "INVALID_COMPANY");
  return {
    username: data.username.trim(),
    fullName: data.fullName.trim(),
    password: typeof data.password === "string" && data.password !== "" ? data.password : undefined,
    role: data.role,
    preferredLang: data.preferredLang,
    isActive: data.isActive !== false,
    shopIds: shopIds.filter((id): id is bigint => id !== null),
    employeeId,
    allowedCompanyId,
  };
}

export async function assertShopsExist(tx: Prisma.TransactionClient, ids: bigint[]): Promise<void> {
  if (ids.length && await tx.shop.count({ where: { id: { in: ids } } }) !== ids.length) {
    throw new ApiError(400, "INVALID_SHOPS");
  }
}

export async function assertCompanyExists(tx: Prisma.TransactionClient, id: bigint | null): Promise<void> {
  if (id !== null && !await tx.company.count({ where: { id } })) throw new ApiError(400, "INVALID_COMPANY");
}

export async function assertAdminStillActive(tx: Prisma.TransactionClient, actorId: bigint): Promise<void> {
  const actor = await tx.user.findUnique({
    where: { id: actorId },
    select: { isActive: true, role: { select: { roleCode: true } } },
  });
  if (!actor?.isActive || actor.role.roleCode !== "FULL_ACCESS_ADMIN") {
    throw new ApiError(403, "ACCESS_DENIED");
  }
}
