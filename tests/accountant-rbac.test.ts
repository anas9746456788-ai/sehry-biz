import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";
import {
  AuthError, assertCompanyAccess, companyScopeWhere, enforceCompanyId, enforceSlotNumber, enforceSlotScope,
  isFinanceRole, rejectAccountant, scopedCompanyId, visibleCompanies, type SessionUser,
} from "../lib/auth";
import { prisma } from "../lib/prisma";
import { parseUserInput } from "../lib/users";

const base: SessionUser = { id: "1", username: "u", fullName: "U", role: "ACCOUNTANT", preferredLang: "en", companyScopeId: null, companyScopeSlot: null };
const admin: SessionUser = { ...base, role: "FULL_ACCESS_ADMIN" };
const allAccountant: SessionUser = base;
const scoped: SessionUser = { ...base, companyScopeId: "7", companyScopeSlot: 2 };
const denied = (fn: () => unknown) => assert.throws(fn, (error) => error instanceof AuthError && error.status === 403);

test("finance role helper admits admin and accountant only", () => {
  assert.equal(isFinanceRole("FULL_ACCESS_ADMIN"), true);
  assert.equal(isFinanceRole("ACCOUNTANT"), true);
  assert.equal(isFinanceRole("SHOP_MANAGER"), false);
  denied(() => rejectAccountant(allAccountant));
  assert.doesNotThrow(() => rejectAccountant(admin));
});

test("single-company accountant scope is enforced server-side regardless of requested company", () => {
  assert.equal(scopedCompanyId(admin), null);
  assert.equal(scopedCompanyId(allAccountant), null);
  assert.equal(scopedCompanyId(scoped), BigInt(7));
  assert.equal(scopedCompanyId({ ...scoped, role: "FULL_ACCESS_ADMIN" }), null);
  assert.equal(enforceCompanyId(admin, BigInt(3)), BigInt(3));
  assert.equal(enforceCompanyId(scoped, undefined), BigInt(7));
  assert.equal(enforceCompanyId(scoped, BigInt(7)), BigInt(7));
  denied(() => enforceCompanyId(scoped, BigInt(3)));
  assert.doesNotThrow(() => assertCompanyAccess(scoped, BigInt(7)));
  denied(() => assertCompanyAccess(scoped, BigInt(3)));
  assert.doesNotThrow(() => assertCompanyAccess(allAccountant, BigInt(3)));
  assert.equal(enforceSlotScope(scoped, "all"), "slot2");
  assert.equal(enforceSlotScope(scoped, "slot2"), "slot2");
  denied(() => enforceSlotScope(scoped, "slot1"));
  assert.equal(enforceSlotScope(allAccountant, "slot1"), "slot1");
  assert.equal(enforceSlotNumber(scoped, null), 2);
  denied(() => enforceSlotNumber(scoped, 1));
  assert.deepEqual(companyScopeWhere(scoped), { companyId: BigInt(7) });
  assert.deepEqual(companyScopeWhere(allAccountant), {});
  const companies = [{ id: BigInt(7), companySlot: 2 }, { id: BigInt(3), companySlot: 1 }];
  assert.deepEqual(visibleCompanies(scoped, companies), [companies[0]]);
  assert.deepEqual(visibleCompanies(scoped, [{ companySlot: 1 }, { companySlot: 2 }]), [{ companySlot: 2 }]);
  assert.equal(visibleCompanies(allAccountant, companies).length, 2);
});

test("user input accepts the accountant role with optional company access only for accountants", () => {
  const user = { username: "acc", fullName: "Accountant", password: "A-secure-password", role: "ACCOUNTANT", preferredLang: "ar", isActive: true, shopIds: [] };
  assert.equal(parseUserInput(user, true).allowedCompanyId, null);
  assert.equal(parseUserInput({ ...user, allowedCompanyId: "" }, true).allowedCompanyId, null);
  assert.equal(parseUserInput({ ...user, allowedCompanyId: "9007199254740993" }, true).allowedCompanyId, BigInt("9007199254740993"));
  assert.throws(() => parseUserInput({ ...user, allowedCompanyId: "-1" }, true), /INVALID_COMPANY/);
  assert.throws(() => parseUserInput({ ...user, allowedCompanyId: 5 }, true), /INVALID_COMPANY/);
  assert.throws(() => parseUserInput({ ...user, shopIds: ["1"] }, true), /INVALID_SHOPS/);
  assert.throws(() => parseUserInput({ ...user, employeeId: "1" }, true), /INVALID_EMPLOYEE/);
  assert.equal(parseUserInput({ ...user, role: "FULL_ACCESS_ADMIN", allowedCompanyId: "4" }, true).allowedCompanyId, null);
  assert.throws(() => parseUserInput({ ...user, role: "AUDITOR" }, true), /INVALID_INPUT/);
});

test("every audit action literal in the codebase fits the 20-character column", () => {
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!/\.tsx?$/.test(name)) continue;
      for (const match of readFileSync(path, "utf8").matchAll(/\baction:\s*"([A-Z_]+)"/g)) {
        if (match[1].length > 20) offenders.push(`${path}: ${match[1]}`);
      }
    }
  };
  for (const dir of ["app", "lib", "prisma"]) walk(join(process.cwd(), dir));
  assert.deepEqual(offenders, []);
});

class Rollback extends Error {}

test("accountant role row, company-scope trigger and audit column limit in PostgreSQL", { skip: !process.env.ACCOUNTANT_DB_TEST }, async () => {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  assert.equal(await prisma.role.count({ where: { roleCode: "ACCOUNTANT" } }), 1);
  const [column] = await prisma.$queryRaw<{ max: number }[]>`SELECT character_maximum_length AS max FROM information_schema.columns
    WHERE table_name = 'audit_logs' AND column_name = 'action'`;
  assert.equal(Number(column.max), 20);
  await assert.rejects(prisma.$transaction(async (tx) => {
    const company = await tx.company.findFirstOrThrow({ orderBy: { companySlot: "asc" } });
    const role = async (roleCode: string) => (await tx.role.findUniqueOrThrow({ where: { roleCode } })).id;
    const accountant = await tx.user.create({ data: { username: `acc-db-${suffix}`, fullName: "Accountant DB", passwordHash: "x",
      roleId: await role("ACCOUNTANT"), allowedCompanyId: company.id } });
    assert.equal(accountant.allowedCompanyId, company.id);
    await tx.auditLog.create({ data: { userId: accountant.id, tableName: "users", recordId: accountant.id, action: "USER_ROLE_SCOPE" } });
    await tx.$executeRaw`SAVEPOINT manager_scope`;
    await assert.rejects(tx.user.create({ data: { username: `mgr-db-${suffix}`, fullName: "Manager DB", passwordHash: "x",
      roleId: await role("SHOP_MANAGER"), allowedCompanyId: company.id } }));
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT manager_scope`;
    await tx.$executeRaw`SAVEPOINT demote`;
    await assert.rejects(tx.user.update({ where: { id: accountant.id }, data: { roleId: await role("FULL_ACCESS_ADMIN") } }));
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT demote`;
    const promoted = await tx.user.update({ where: { id: accountant.id }, data: { roleId: await role("FULL_ACCESS_ADMIN"), allowedCompanyId: null } });
    assert.equal(promoted.allowedCompanyId, null);
    await tx.$executeRaw`SAVEPOINT long_action`;
    await assert.rejects(tx.auditLog.create({ data: { userId: accountant.id, tableName: "users", recordId: accountant.id, action: "X".repeat(21) } }));
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT long_action`;
    throw new Rollback();
  }, { timeout: 60_000, maxWait: 30_000 }), Rollback);
  assert.equal(await prisma.user.count({ where: { username: { contains: suffix } } }), 0);
});
