DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BankReconciliationStatus') THEN
    CREATE TYPE "BankReconciliationStatus" AS ENUM ('DRAFT', 'RECONCILED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BankStatementMatchStatus') THEN
    CREATE TYPE "BankStatementMatchStatus" AS ENUM ('UNMATCHED', 'MATCHED', 'ADJUSTED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FiscalPeriodStatus') THEN
    CREATE TYPE "FiscalPeriodStatus" AS ENUM ('OPEN', 'LOCKED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "bank_accounts" (
  "id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "gl_account_id" BIGINT,
  "name_en" VARCHAR(200) NOT NULL,
  "name_ar" VARCHAR(200) NOT NULL,
  "bank_name" VARCHAR(200) NOT NULL,
  "account_number" VARCHAR(40) NOT NULL,
  "iban" VARCHAR(24) NOT NULL,
  "opening_balance" DECIMAL(15,2) NOT NULL DEFAULT 0,
  "opening_balance_date" DATE NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "bank_accounts_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "bank_accounts_gl_fkey" FOREIGN KEY ("gl_account_id") REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "bank_accounts_company_account_key" UNIQUE ("company_id", "account_number"),
  CONSTRAINT "bank_accounts_saudi_iban" CHECK ("iban" ~ '^SA[0-9A-Z]{22}$')
);

CREATE INDEX IF NOT EXISTS "bank_accounts_company_id_is_active_idx" ON "bank_accounts"("company_id", "is_active");

CREATE TABLE IF NOT EXISTS "bank_reconciliations" (
  "id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "bank_account_id" BIGINT NOT NULL,
  "statement_from_date" DATE NOT NULL,
  "statement_to_date" DATE NOT NULL,
  "statement_opening_balance" DECIMAL(15,2) NOT NULL,
  "statement_closing_balance" DECIMAL(15,2) NOT NULL,
  "book_closing_balance" DECIMAL(15,2) NOT NULL,
  "difference_amount" DECIMAL(15,2) NOT NULL,
  "status" "BankReconciliationStatus" NOT NULL DEFAULT 'DRAFT',
  "reconciled_by_id" BIGINT,
  "reconciled_at" TIMESTAMP(3),
  "notes" VARCHAR(500),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "bank_reconciliations_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "bank_reconciliations_account_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "bank_reconciliations_user_fkey" FOREIGN KEY ("reconciled_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "bank_reconciliations_period_key" UNIQUE ("company_id", "bank_account_id", "statement_from_date", "statement_to_date"),
  CONSTRAINT "bank_reconciliations_period" CHECK ("statement_to_date" >= "statement_from_date")
);

CREATE INDEX IF NOT EXISTS "bank_reconciliations_company_id_status_idx" ON "bank_reconciliations"("company_id", "status");

CREATE TABLE IF NOT EXISTS "bank_statement_lines" (
  "id" BIGSERIAL PRIMARY KEY,
  "reconciliation_id" BIGINT NOT NULL,
  "txn_date" DATE NOT NULL,
  "description" VARCHAR(500) NOT NULL,
  "reference_no" VARCHAR(100),
  "debit_amount" DECIMAL(15,2) NOT NULL DEFAULT 0,
  "credit_amount" DECIMAL(15,2) NOT NULL DEFAULT 0,
  "match_status" "BankStatementMatchStatus" NOT NULL DEFAULT 'UNMATCHED',
  "matched_source_type" VARCHAR(30),
  "matched_source_id" VARCHAR(60),
  "matched_journal_line_id" VARCHAR(60),
  "notes" VARCHAR(500),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "bank_statement_lines_reconciliation_fkey" FOREIGN KEY ("reconciliation_id") REFERENCES "bank_reconciliations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "bank_statement_lines_amounts" CHECK ("debit_amount" >= 0 AND "credit_amount" >= 0 AND NOT ("debit_amount" > 0 AND "credit_amount" > 0)),
  CONSTRAINT "bank_statement_lines_match_target" CHECK (
    ("match_status" = 'UNMATCHED' AND "matched_source_id" IS NULL) OR
    ("match_status" <> 'UNMATCHED' AND "matched_source_id" IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS "bank_statement_lines_reconciliation_id_match_status_idx" ON "bank_statement_lines"("reconciliation_id", "match_status");
CREATE UNIQUE INDEX IF NOT EXISTS "bank_statement_lines_duplicate_match"
  ON "bank_statement_lines"("reconciliation_id", "matched_source_type", "matched_source_id")
  WHERE "match_status" IN ('MATCHED', 'ADJUSTED') AND "matched_source_id" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "fiscal_periods" (
  "id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "name" VARCHAR(7) NOT NULL,
  "start_date" DATE NOT NULL,
  "end_date" DATE NOT NULL,
  "status" "FiscalPeriodStatus" NOT NULL DEFAULT 'OPEN',
  "locked_by_id" BIGINT,
  "locked_at" TIMESTAMP(3),
  "lock_note" VARCHAR(500),
  "reopened_by_id" BIGINT,
  "reopened_at" TIMESTAMP(3),
  "reopen_reason" VARCHAR(500),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "fiscal_periods_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fiscal_periods_locked_by_fkey" FOREIGN KEY ("locked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fiscal_periods_reopened_by_fkey" FOREIGN KEY ("reopened_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fiscal_periods_company_name_key" UNIQUE ("company_id", "name"),
  CONSTRAINT "fiscal_periods_valid_dates" CHECK ("end_date" >= "start_date")
);

CREATE INDEX IF NOT EXISTS "fiscal_periods_company_dates_idx" ON "fiscal_periods"("company_id", "start_date", "end_date");

CREATE OR REPLACE FUNCTION "fiscal_period_no_overlap"()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "fiscal_periods"
    WHERE "company_id" = NEW."company_id"
      AND "id" <> COALESCE(NEW."id", 0)
      AND NEW."start_date" <= "end_date"
      AND NEW."end_date" >= "start_date"
  ) THEN
    RAISE EXCEPTION 'Fiscal period overlaps another period' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS "fiscal_period_overlap_guard" ON "fiscal_periods";
CREATE TRIGGER "fiscal_period_overlap_guard"
BEFORE INSERT OR UPDATE ON "fiscal_periods"
FOR EACH ROW EXECUTE FUNCTION "fiscal_period_no_overlap"();

CREATE OR REPLACE FUNCTION "bank_reconciliation_immutability"()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'RECONCILED' THEN
    RAISE EXCEPTION 'Reconciled bank reconciliation cannot be altered' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS "bank_reconciliation_finalized_guard" ON "bank_reconciliations";
CREATE TRIGGER "bank_reconciliation_finalized_guard"
BEFORE UPDATE OR DELETE ON "bank_reconciliations"
FOR EACH ROW EXECUTE FUNCTION "bank_reconciliation_immutability"();

CREATE OR REPLACE FUNCTION "bank_statement_line_immutability"()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE reconciliation_status "BankReconciliationStatus";
BEGIN
  SELECT "status" INTO reconciliation_status FROM "bank_reconciliations" WHERE "id" = OLD."reconciliation_id";
  IF reconciliation_status = 'RECONCILED' THEN
    RAISE EXCEPTION 'Matched bank statement line cannot be altered after reconciliation' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS "bank_statement_line_finalized_guard" ON "bank_statement_lines";
CREATE TRIGGER "bank_statement_line_finalized_guard"
BEFORE UPDATE OR DELETE ON "bank_statement_lines"
FOR EACH ROW EXECUTE FUNCTION "bank_statement_line_immutability"();

INSERT INTO "chart_of_accounts" ("account_code", "name_en", "name_ar", "account_type", "is_system_account")
VALUES ('6080', 'Bank Charges Expense', 'مصروف رسوم البنك', 'EXPENSE', TRUE)
ON CONFLICT ("account_code") DO UPDATE SET
  "name_en" = EXCLUDED."name_en",
  "name_ar" = EXCLUDED."name_ar",
  "account_type" = 'EXPENSE',
  "is_system_account" = TRUE;
