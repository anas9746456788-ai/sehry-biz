-- Fixes bank reconciliation immutability triggers (Audit 5.4) without editing the original migration.
-- 1) BEFORE DELETE triggers must RETURN OLD: NEW is NULL on DELETE, so returning it silently skipped every delete,
--    including permitted deletes of DRAFT reconciliations and their statement lines.
-- 2) Statement lines can no longer be inserted into a RECONCILED reconciliation (previously only enforced in the app).

CREATE OR REPLACE FUNCTION "bank_reconciliation_immutability"()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'RECONCILED' THEN
    RAISE EXCEPTION 'Reconciled bank reconciliation cannot be altered' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "bank_statement_line_immutability"()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE reconciliation_status "BankReconciliationStatus";
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT "status" INTO reconciliation_status FROM "bank_reconciliations" WHERE "id" = NEW."reconciliation_id";
    IF reconciliation_status = 'RECONCILED' THEN
      RAISE EXCEPTION 'Bank statement lines cannot be added after reconciliation' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  SELECT "status" INTO reconciliation_status FROM "bank_reconciliations" WHERE "id" = OLD."reconciliation_id";
  IF reconciliation_status = 'RECONCILED' THEN
    RAISE EXCEPTION 'Matched bank statement line cannot be altered after reconciliation' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS "bank_statement_line_insert_guard" ON "bank_statement_lines";
CREATE TRIGGER "bank_statement_line_insert_guard"
BEFORE INSERT ON "bank_statement_lines"
FOR EACH ROW EXECUTE FUNCTION "bank_statement_line_immutability"();
