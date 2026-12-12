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
  IF NEW.is_locked
     AND (to_jsonb(NEW) - 'is_locked') IS DISTINCT FROM (to_jsonb(OLD) - 'is_locked') THEN
    RAISE EXCEPTION 'financial record must be locked separately from updates' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION shehry_biz_lock_journal_entries()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_locked THEN
      RAISE EXCEPTION 'journal entry must be created unlocked' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;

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
  parent_id BIGINT;
  locked BOOLEAN;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.journal_entry_id IS DISTINCT FROM NEW.journal_entry_id THEN
    FOR parent_id IN
      SELECT DISTINCT parent.entry_id
      FROM unnest(ARRAY[OLD.journal_entry_id, NEW.journal_entry_id]) AS parent(entry_id)
      ORDER BY parent.entry_id
    LOOP
      SELECT is_locked INTO locked FROM journal_entries WHERE id = parent_id FOR UPDATE;
      IF locked THEN
        RAISE EXCEPTION 'lines of a locked journal entry cannot be changed' USING ERRCODE = '55000';
      END IF;
    END LOOP;
    RETURN NEW;
  END IF;

  journal_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.journal_entry_id ELSE NEW.journal_entry_id END;
  SELECT is_locked INTO locked FROM journal_entries WHERE id = journal_id FOR UPDATE;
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
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'APPROVED' THEN
      RAISE EXCEPTION 'payroll must be created as a draft' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'APPROVED' THEN
      RAISE EXCEPTION 'approved payroll cannot be deleted' USING ERRCODE = '55000';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'APPROVED' THEN
    RAISE EXCEPTION 'approved payroll cannot be updated' USING ERRCODE = '55000';
  END IF;
  IF NEW.status = 'APPROVED'
     AND (to_jsonb(NEW) - 'status' - 'approved_by' - 'approved_at')
       IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'approved_by' - 'approved_at') THEN
    RAISE EXCEPTION 'payroll must be approved without changing its reviewed data' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION shehry_biz_lock_approved_salary_slips()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_id BIGINT;
  parent_status TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.payroll_run_id IS DISTINCT FROM NEW.payroll_run_id THEN
    FOR parent_id IN
      SELECT DISTINCT parent.id
      FROM unnest(ARRAY[OLD.payroll_run_id, NEW.payroll_run_id]) AS parent(id)
      ORDER BY parent.id
    LOOP
      SELECT status INTO parent_status FROM payroll_runs WHERE id = parent_id FOR UPDATE;
      IF parent_status = 'APPROVED' THEN
        RAISE EXCEPTION 'salary slips of approved payroll cannot be changed' USING ERRCODE = '55000';
      END IF;
    END LOOP;
    RETURN NEW;
  END IF;

  parent_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.payroll_run_id ELSE NEW.payroll_run_id END;
  SELECT status INTO parent_status FROM payroll_runs WHERE id = parent_id FOR UPDATE;
  IF parent_status = 'APPROVED' THEN
    RAISE EXCEPTION 'salary slips of approved payroll cannot be changed' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS journal_entries_locked_guard ON journal_entries;
CREATE TRIGGER journal_entries_locked_guard
BEFORE INSERT OR UPDATE OR DELETE ON journal_entries
FOR EACH ROW EXECUTE FUNCTION shehry_biz_lock_journal_entries();

DROP TRIGGER IF EXISTS payroll_runs_approved_guard ON payroll_runs;
CREATE TRIGGER payroll_runs_approved_guard
BEFORE INSERT OR UPDATE OR DELETE ON payroll_runs
FOR EACH ROW EXECUTE FUNCTION shehry_biz_lock_approved_payroll();

DROP TRIGGER IF EXISTS salary_slips_approved_guard ON salary_slips;
CREATE TRIGGER salary_slips_approved_guard
BEFORE INSERT OR UPDATE OR DELETE ON salary_slips
FOR EACH ROW EXECUTE FUNCTION shehry_biz_lock_approved_salary_slips();
