import type { CustomFieldEntityType, Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api";
import { assertCompanyAccess, type SessionUser } from "@/lib/auth";

export const CUSTOM_FIELD_ENTITY_TYPES: readonly CustomFieldEntityType[] = [
  "EMPLOYEE", "SHOP", "SUPPLIER", "CREDIT_CUSTOMER", "BILL", "EXPENSE", "CREDIT_INVOICE",
];

export function isCustomFieldEntityType(value: unknown): value is CustomFieldEntityType {
  return typeof value === "string" && (CUSTOM_FIELD_ENTITY_TYPES as readonly string[]).includes(value);
}

/** Ownership and edit state of the record a custom-field value is attached to. */
export type CustomFieldTarget = {
  /** null for global master data (suppliers are shared across companies). */
  companyId: bigint | null;
  /** null when the record is not tied to a single shop (company-level or head-office rows). */
  shopId: bigint | null;
  /** Record is locked/finalized and must not be mutated. */
  locked: boolean;
  /** Transaction date whose fiscal period must be open before mutating. */
  periodDate: Date | null;
};

type TargetDb = Pick<Prisma.TransactionClient,
  "$queryRaw" | "employee" | "shop" | "supplier" | "creditCustomer" | "purchaseBill" | "companyExpense" | "creditInvoice">;

/** Resolves the real target record; `forUpdate` row-locks transactional records against concurrent lock/post. */
export async function loadCustomFieldTarget(
  db: TargetDb, entityType: CustomFieldEntityType, id: bigint, forUpdate = false,
): Promise<CustomFieldTarget | null> {
  switch (entityType) {
    case "EMPLOYEE": {
      const row = await db.employee.findUnique({ where: { id }, select: { shopId: true, shop: { select: { companyId: true } } } });
      return row && { companyId: row.shop.companyId, shopId: row.shopId, locked: false, periodDate: null };
    }
    case "SHOP": {
      const row = await db.shop.findUnique({ where: { id }, select: { id: true, companyId: true } });
      return row && { companyId: row.companyId, shopId: row.id, locked: false, periodDate: null };
    }
    case "SUPPLIER": {
      const row = await db.supplier.findUnique({ where: { id }, select: { id: true } });
      return row && { companyId: null, shopId: null, locked: false, periodDate: null };
    }
    case "CREDIT_CUSTOMER": {
      const row = await db.creditCustomer.findUnique({ where: { id }, select: { companyId: true } });
      return row && { companyId: row.companyId, shopId: null, locked: false, periodDate: null };
    }
    case "BILL": {
      if (forUpdate) await db.$queryRaw`SELECT id FROM purchase_bills WHERE id = ${id} FOR UPDATE`;
      const row = await db.purchaseBill.findUnique({ where: { id }, select: { companyId: true, shopId: true, isLocked: true, billDate: true } });
      return row && { companyId: row.companyId, shopId: row.shopId, locked: row.isLocked, periodDate: row.billDate };
    }
    case "EXPENSE": {
      if (forUpdate) await db.$queryRaw`SELECT id FROM company_expenses WHERE id = ${id} FOR UPDATE`;
      const row = await db.companyExpense.findUnique({ where: { id }, select: { companyId: true, shopId: true, isLocked: true, expenseDate: true } });
      return row && { companyId: row.companyId, shopId: row.shopId, locked: row.isLocked, periodDate: row.expenseDate };
    }
    case "CREDIT_INVOICE": {
      if (forUpdate) await db.$queryRaw`SELECT id FROM credit_invoices WHERE id = ${id} FOR UPDATE`;
      const row = await db.creditInvoice.findUnique({ where: { id }, select: { companyId: true, shopId: true, status: true, invoiceDate: true } });
      // Only drafts are editable; posted/partial/paid/void invoices are finalized.
      return row && { companyId: row.companyId, shopId: row.shopId, locked: row.status !== "DRAFT", periodDate: row.invoiceDate };
    }
  }
}

/**
 * Entity-level authorization for custom-field reads/writes.
 * `managerShopIds` must be the caller's assigned shops when the caller is a SHOP_MANAGER.
 */
export function authorizeCustomFieldTarget(
  user: SessionUser, target: CustomFieldTarget | null, companyId: bigint,
  managerShopIds: readonly bigint[] | null, mutation: boolean,
): CustomFieldTarget {
  if (!target) throw new ApiError(404, "NOT_FOUND");
  if (target.companyId !== null) {
    if (target.companyId !== companyId) throw new ApiError(403, "ACCESS_DENIED");
    assertCompanyAccess(user, target.companyId);
  }
  if (user.role === "SHOP_MANAGER" && (target.shopId === null || !managerShopIds?.includes(target.shopId))) {
    throw new ApiError(403, "ACCESS_DENIED");
  }
  if (mutation && target.locked) throw new ApiError(409, "RECORD_LOCKED");
  return target;
}
