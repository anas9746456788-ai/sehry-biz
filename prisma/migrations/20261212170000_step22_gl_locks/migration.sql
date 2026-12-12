CREATE OR REPLACE FUNCTION shehry_biz_lock_financial_records()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_locked THEN
      RAISE EXCEPTION 'locked financial record cannot be deleted' USING ERRCODE = '55000';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.is_locked THEN
    RAISE EXCEPTION 'locked financial record cannot be updated' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION shehry_biz_lock_journal_entries()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_locked THEN
      RAISE EXCEPTION 'locked journal entry cannot be deleted' USING ERRCODE = '55000';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.is_locked THEN
    RAISE EXCEPTION 'locked journal entry cannot be updated' USING ERRCODE = '55000';
  END IF;
  IF NOT NEW.is_locked THEN
    RETURN NEW;
  END IF;
  IF NEW.voucher_no IS DISTINCT FROM OLD.voucher_no
     OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.entry_date IS DISTINCT FROM OLD.entry_date
     OR NEW.ref_table IS DISTINCT FROM OLD.ref_table
     OR NEW.ref_id IS DISTINCT FROM OLD.ref_id
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.is_reversal IS DISTINCT FROM OLD.is_reversal
     OR NEW.reversed_entry_id IS DISTINCT FROM OLD.reversed_entry_id
     OR NEW.posted_by IS DISTINCT FROM OLD.posted_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'journal entry must be finalized by locking only' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION shehry_biz_lock_journal_lines()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  journal_id BIGINT;
  locked BOOLEAN;
BEGIN
  journal_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.journal_entry_id ELSE NEW.journal_entry_id END;
  SELECT is_locked INTO locked FROM journal_entries WHERE id = journal_id;
  IF locked THEN
    RAISE EXCEPTION 'lines of a locked journal entry cannot be changed' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION shehry_biz_lock_approved_payroll()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'APPROVED' THEN
      RAISE EXCEPTION 'approved payroll cannot be deleted' USING ERRCODE = '55000';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'APPROVED' THEN
    RAISE EXCEPTION 'approved payroll cannot be updated' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS daily_pos_sales_locked_guard ON daily_pos_sales;
CREATE TRIGGER daily_pos_sales_locked_guard
BEFORE UPDATE OR DELETE ON daily_pos_sales
FOR EACH ROW EXECUTE FUNCTION shehry_biz_lock_financial_records();

DROP TRIGGER IF EXISTS purchase_bills_locked_guard ON purchase_bills;
CREATE TRIGGER purchase_bills_locked_guard
BEFORE UPDATE OR DELETE ON purchase_bills
FOR EACH ROW EXECUTE FUNCTION shehry_biz_lock_financial_records();

DROP TRIGGER IF EXISTS company_expenses_locked_guard ON company_expenses;
CREATE TRIGGER company_expenses_locked_guard
BEFORE UPDATE OR DELETE ON company_expenses
FOR EACH ROW EXECUTE FUNCTION shehry_biz_lock_financial_records();

DROP TRIGGER IF EXISTS payroll_runs_approved_guard ON payroll_runs;
CREATE TRIGGER payroll_runs_approved_guard
BEFORE UPDATE OR DELETE ON payroll_runs
FOR EACH ROW EXECUTE FUNCTION shehry_biz_lock_approved_payroll();

DROP TRIGGER IF EXISTS journal_entries_locked_guard ON journal_entries;
CREATE TRIGGER journal_entries_locked_guard
BEFORE UPDATE OR DELETE ON journal_entries
FOR EACH ROW EXECUTE FUNCTION shehry_biz_lock_journal_entries();

DROP TRIGGER IF EXISTS journal_entry_lines_locked_guard ON journal_entry_lines;
CREATE TRIGGER journal_entry_lines_locked_guard
BEFORE INSERT OR UPDATE OR DELETE ON journal_entry_lines
FOR EACH ROW EXECUTE FUNCTION shehry_biz_lock_journal_lines();
