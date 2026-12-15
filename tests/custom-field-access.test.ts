import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "../lib/api";
import { AuthError, type SessionUser } from "../lib/auth";
import { authorizeCustomFieldTarget, loadCustomFieldTarget, type CustomFieldTarget } from "../lib/custom-field-access";
import { isPageAllowed } from "../lib/route-access";

const base: SessionUser = { id: "1", username: "u", fullName: "U", role: "FULL_ACCESS_ADMIN", preferredLang: "en", companyScopeId: null, companyScopeSlot: null };
const admin = base;
const manager: SessionUser = { ...base, role: "SHOP_MANAGER" };
const scopedAccountant: SessionUser = { ...base, role: "ACCOUNTANT", companyScopeId: "7", companyScopeSlot: 1 };
const expense = (over: Partial<CustomFieldTarget> = {}): CustomFieldTarget =>
  ({ companyId: BigInt(7), shopId: BigInt(10), locked: false, periodDate: new Date("2026-01-05"), ...over });
const fails = (status: number, fn: () => unknown) => assert.throws(fn, (error) =>
  (error instanceof ApiError || error instanceof AuthError) && error.status === status);

for (const mutation of [false, true]) {
  const verb = mutation ? "POST" : "GET";

  test(`custom fields ${verb}: SHOP_MANAGER is denied outside assigned shops`, () => {
    assert.doesNotThrow(() => authorizeCustomFieldTarget(manager, expense(), BigInt(7), [BigInt(10)], mutation));
    fails(403, () => authorizeCustomFieldTarget(manager, expense({ shopId: BigInt(11) }), BigInt(7), [BigInt(10)], mutation));
    fails(403, () => authorizeCustomFieldTarget(manager, expense({ shopId: null }), BigInt(7), [BigInt(10)], mutation));
    fails(403, () => authorizeCustomFieldTarget(manager, expense(), BigInt(7), [], mutation));
  });

  test(`custom fields ${verb}: scoped ACCOUNTANT is denied cross-company targets`, () => {
    assert.doesNotThrow(() => authorizeCustomFieldTarget(scopedAccountant, expense(), BigInt(7), null, mutation));
    // Target owned by another company, even when the requested definition company is in scope.
    fails(403, () => authorizeCustomFieldTarget(scopedAccountant, expense({ companyId: BigInt(8) }), BigInt(7), null, mutation));
    fails(403, () => authorizeCustomFieldTarget(scopedAccountant, expense({ companyId: BigInt(8) }), BigInt(8), null, mutation));
    // Definitions of one company may not be attached to another company's record, even by admins.
    fails(403, () => authorizeCustomFieldTarget(admin, expense({ companyId: BigInt(8) }), BigInt(7), null, mutation));
  });

  test(`custom fields ${verb}: missing target returns 404`, () => {
    fails(404, () => authorizeCustomFieldTarget(admin, null, BigInt(7), null, mutation));
    fails(404, () => authorizeCustomFieldTarget(manager, null, BigInt(7), [BigInt(10)], mutation));
  });
}

test("custom fields: locked/finalized targets reject mutation but stay readable", () => {
  for (const user of [admin, scopedAccountant]) {
    fails(409, () => authorizeCustomFieldTarget(user, expense({ locked: true }), BigInt(7), null, true));
    assert.doesNotThrow(() => authorizeCustomFieldTarget(user, expense({ locked: true }), BigInt(7), null, false));
  }
  fails(409, () => authorizeCustomFieldTarget(manager, expense({ locked: true }), BigInt(7), [BigInt(10)], true));
});

test("custom fields: target loader maps entity ownership and lock state", async () => {
  const locks: string[] = [];
  const row = (value: unknown) => ({ findUnique: async () => value });
  const db = {
    $queryRaw: async (sql: TemplateStringsArray) => { locks.push(sql.join("?")); return []; },
    employee: row({ shopId: BigInt(10), shop: { companyId: BigInt(7) } }),
    shop: row(null),
    supplier: row({ id: BigInt(3) }),
    creditCustomer: row({ companyId: BigInt(7) }),
    purchaseBill: row({ companyId: BigInt(7), shopId: BigInt(10), isLocked: true, billDate: new Date("2026-01-01") }),
    companyExpense: row({ companyId: BigInt(7), shopId: null, isLocked: false, expenseDate: new Date("2026-01-02") }),
    creditInvoice: row({ companyId: BigInt(7), shopId: BigInt(10), status: "POSTED", invoiceDate: new Date("2026-01-03") }),
  } as unknown as Parameters<typeof loadCustomFieldTarget>[0];
  const id = BigInt(1);
  assert.equal(await loadCustomFieldTarget(db, "SHOP", id), null);
  assert.deepEqual(await loadCustomFieldTarget(db, "EMPLOYEE", id), { companyId: BigInt(7), shopId: BigInt(10), locked: false, periodDate: null });
  assert.deepEqual(await loadCustomFieldTarget(db, "SUPPLIER", id), { companyId: null, shopId: null, locked: false, periodDate: null });
  assert.equal((await loadCustomFieldTarget(db, "BILL", id, true))?.locked, true);
  assert.equal((await loadCustomFieldTarget(db, "EXPENSE", id, true))?.shopId, null);
  assert.equal((await loadCustomFieldTarget(db, "CREDIT_INVOICE", id, true))?.locked, true);
  assert.deepEqual(locks.map((sql) => /FROM (\w+)/.exec(sql)?.[1]), ["purchase_bills", "company_expenses", "credit_invoices"]);
});

test("/transfers page gate matches the API: accountant blocked, admin and manager allowed", () => {
  for (const path of ["/transfers", "/transfers/", "/transfers/123"]) {
    assert.equal(isPageAllowed("ACCOUNTANT", path), false);
    assert.equal(isPageAllowed("FULL_ACCESS_ADMIN", path), true);
    assert.equal(isPageAllowed("SHOP_MANAGER", path), true);
  }
  assert.equal(isPageAllowed("ACCOUNTANT", "/transfers-report"), true);
  assert.equal(isPageAllowed("ACCOUNTANT", "/employees/transfers"), false);
  assert.equal(isPageAllowed("ACCOUNTANT", "/employees"), true);
  assert.equal(isPageAllowed("ACCOUNTANT", "/manager-dashboard"), false);
});
