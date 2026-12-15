import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { ApiError } from "../lib/api";
import type { SessionUser } from "../lib/auth";
import { assertReconDraft, verifiedClearedBalance, verifyBookMatch, type ResolvedBookSource } from "../lib/bank-reconciliation";
import { lockDraftReconciliation, verifyReconciliationForFinalize } from "../lib/bank-reconciliation-books";

const D = (value: string | number) => new Prisma.Decimal(value);
const credit = (amount: number) => ({ debitAmount: D(0), creditAmount: D(amount) });
const debit = (amount: number) => ({ debitAmount: D(amount), creditAmount: D(0) });
const valid: ResolvedBookSource = { companyId: BigInt(1), approved: true, journal: { isLocked: true, isReversal: false, reversed: false }, bankMovement: D(100) };
const ctx = { companyId: BigInt(1), alreadyMatched: false };
const rejects = (status: number, code: string) => (error: unknown) => error instanceof ApiError && error.status === status && error.code === code;
const admin: SessionUser = { id: "1", username: "admin", fullName: "Admin", role: "FULL_ACCESS_ADMIN", preferredLang: "en", companyScopeId: null, companyScopeSlot: null };
const scopedAccountant: SessionUser = { ...admin, id: "2", role: "ACCOUNTANT", companyScopeId: "2", companyScopeSlot: 1 };

test("/match rejects nonexistent, wrong-company, wrong-account, unposted, reversed, matched and mismatched sources", () => {
  assert.throws(() => verifyBookMatch(credit(100), null, ctx), rejects(404, "BOOK_SOURCE_NOT_FOUND"));
  assert.throws(() => verifyBookMatch(credit(100), { ...valid, companyId: BigInt(2) }, ctx), rejects(404, "BOOK_SOURCE_NOT_FOUND"));
  assert.throws(() => verifyBookMatch(credit(100), { ...valid, bankMovement: null }, ctx), rejects(400, "BOOK_SOURCE_WRONG_ACCOUNT"));
  assert.throws(() => verifyBookMatch(credit(100), { ...valid, approved: false }, ctx), rejects(409, "BOOK_SOURCE_NOT_POSTED"));
  assert.throws(() => verifyBookMatch(credit(100), { ...valid, journal: null }, ctx), rejects(409, "BOOK_SOURCE_NOT_POSTED"));
  assert.throws(() => verifyBookMatch(credit(100), { ...valid, journal: { isLocked: true, isReversal: false, reversed: true } }, ctx), rejects(409, "BOOK_SOURCE_REVERSED"));
  assert.throws(() => verifyBookMatch(credit(100), valid, { ...ctx, alreadyMatched: true }), rejects(409, "SOURCE_ALREADY_MATCHED"));
  assert.throws(() => verifyBookMatch(debit(100), valid, ctx), rejects(400, "BOOK_DIRECTION_MISMATCH"));
  assert.throws(() => verifyBookMatch(credit(99.99), valid, ctx), rejects(400, "BOOK_AMOUNT_MISMATCH"));
  assert.throws(() => verifyBookMatch(debit(0), valid, ctx), rejects(400, "LINE_EMPTY"));
  assert.equal(verifyBookMatch(credit(100), valid, ctx).toFixed(2), "100.00");
  assert.equal(verifyBookMatch(debit(40), { ...valid, bankMovement: D(-40) }, ctx).toFixed(2), "-40.00");
});

type FakeLine = { id: bigint; matchStatus: string; matchedSourceType: string | null; matchedSourceId: string | null; matchedJournalLineId: string | null; debitAmount: Prisma.Decimal; creditAmount: Prisma.Decimal };

function finalizeTx(journalLine: unknown, opts: { reversed?: boolean; matchedElsewhere?: boolean } = {}) {
  return {
    $queryRaw: async () => [],
    journalEntryLine: { findUnique: async () => journalLine },
    journalEntry: { count: async () => (opts.reversed ? 1 : 0) },
    bankStatementLine: { findFirst: async () => (opts.matchedElsewhere ? { id: BigInt(99) } : null) },
  } as unknown as Prisma.TransactionClient;
}

const bankGl = BigInt(10);
const bookLine = (amount: number, overrides: Record<string, unknown> = {}) => ({ accountId: bankGl, debit: D(amount), credit: D(0),
  journalEntry: { id: BigInt(7), companyId: BigInt(1), isLocked: true, isReversal: false, refTable: "purchase_bills" }, ...overrides });
const matched = (amount: number): FakeLine => ({ id: BigInt(1), matchStatus: "MATCHED", matchedSourceType: "JOURNAL_LINE", matchedSourceId: "5", matchedJournalLineId: "5", ...credit(amount) });
const recon = (lines: FakeLine[], closing: number) => ({ companyId: BigInt(1), statementOpeningBalance: D(1000), statementClosingBalance: D(closing), bankAccount: { glAccountId: bankGl }, lines });

test("/finalize rejects matches without verified book support and unreconciled verified balances", async () => {
  assert.equal((await verifyReconciliationForFinalize(finalizeTx(bookLine(100)), recon([matched(100)], 1100))).toFixed(2), "1100.00");
  await assert.rejects(verifyReconciliationForFinalize(finalizeTx(null), recon([matched(100)], 1100)), rejects(409, "MATCH_NOT_VERIFIED"));
  await assert.rejects(verifyReconciliationForFinalize(finalizeTx(bookLine(100), { reversed: true }), recon([matched(100)], 1100)), rejects(409, "MATCH_NOT_VERIFIED"));
  await assert.rejects(verifyReconciliationForFinalize(finalizeTx(bookLine(100, { accountId: BigInt(11) })), recon([matched(100)], 1100)), rejects(409, "MATCH_NOT_VERIFIED"));
  await assert.rejects(verifyReconciliationForFinalize(finalizeTx(bookLine(100), { matchedElsewhere: true }), recon([matched(100)], 1100)), rejects(409, "MATCH_NOT_VERIFIED"));
  await assert.rejects(verifyReconciliationForFinalize(finalizeTx(bookLine(90)), recon([matched(100)], 1100)), rejects(409, "MATCH_NOT_VERIFIED"));
  // Raw match flags alone cannot satisfy the balance equation: no verified movement leaves a 100.00 difference.
  await assert.rejects(verifyReconciliationForFinalize(finalizeTx(null), recon([], 1100)), rejects(400, "RECON_NOT_ZERO"));
  assert.equal(verifiedClearedBalance(D(1000), D(1100), [D(100)]).difference.toFixed(2), "0.00");
});

function lockTx(rows: { company_id: bigint; status: string }[]) {
  const calls = { sql: "", loaded: false };
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => { calls.sql = strings.join("?"); return rows; },
    bankReconciliation: { findUniqueOrThrow: async () => { calls.loaded = true; return { id: BigInt(1) }; } },
  } as unknown as Prisma.TransactionClient;
  return { tx, calls };
}

test("mutating transitions take the parent row lock and reject a FINALIZED/RECONCILED parent with 409", async () => {
  const locked = lockTx([{ company_id: BigInt(1), status: "RECONCILED" }]);
  await assert.rejects(lockDraftReconciliation(locked.tx, BigInt(1), admin), rejects(409, "RECON_LOCKED"));
  assert.match(locked.calls.sql, /FOR UPDATE/);
  assert.equal(locked.calls.loaded, false);
  assert.throws(() => assertReconDraft("FINALIZED"), rejects(409, "RECON_LOCKED"));
  await assert.rejects(lockDraftReconciliation(lockTx([]).tx, BigInt(1), admin), rejects(404, "NOT_FOUND"));
  await assert.rejects(lockDraftReconciliation(lockTx([{ company_id: BigInt(1), status: "DRAFT" }]).tx, BigInt(1), scopedAccountant), (error: unknown) => (error as { status?: number }).status === 403);
  const draft = lockTx([{ company_id: BigInt(1), status: "DRAFT" }]);
  await lockDraftReconciliation(draft.tx, BigInt(1), admin);
  assert.equal(draft.calls.loaded, true);
});
