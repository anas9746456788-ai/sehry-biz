-- CreateEnum
CREATE TYPE "CashDepositStatus" AS ENUM ('SUBMITTED', 'VERIFIED', 'REJECTED');

-- AlterTable
ALTER TABLE "daily_pos_sales" ADD COLUMN     "actual_cash_counted" DECIMAL(15,2),
ADD COLUMN     "cash_variance" DECIMAL(15,2),
ADD COLUMN     "variance_note" VARCHAR(300);

-- CreateTable
CREATE TABLE "cash_deposits" (
    "id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "shop_id" BIGINT NOT NULL,
    "daily_sale_id" BIGINT,
    "covered_from_date" DATE,
    "covered_to_date" DATE,
    "deposit_date" DATE NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "bank_name_or_account" VARCHAR(150) NOT NULL,
    "reference_no" VARCHAR(100),
    "deposited_by_name" VARCHAR(150),
    "slip_image_url" TEXT,
    "status" "CashDepositStatus" NOT NULL DEFAULT 'SUBMITTED',
    "rejection_reason" VARCHAR(300),
    "submitted_by_id" BIGINT NOT NULL,
    "verified_by_id" BIGINT,
    "verified_at" TIMESTAMP(3),
    "notes" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_deposits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cash_deposits_company_id_deposit_date_idx" ON "cash_deposits"("company_id", "deposit_date");

-- CreateIndex
CREATE INDEX "cash_deposits_shop_id_status_idx" ON "cash_deposits"("shop_id", "status");

-- AddForeignKey
ALTER TABLE "cash_deposits" ADD CONSTRAINT "cash_deposits_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_deposits" ADD CONSTRAINT "cash_deposits_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_deposits" ADD CONSTRAINT "cash_deposits_daily_sale_id_fkey" FOREIGN KEY ("daily_sale_id") REFERENCES "daily_pos_sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_deposits" ADD CONSTRAINT "cash_deposits_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_deposits" ADD CONSTRAINT "cash_deposits_verified_by_id_fkey" FOREIGN KEY ("verified_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ==========================================
-- Upgrade 2 integrity. No Step 22 or Upgrade 1 function/trigger is changed.
-- ==========================================
INSERT INTO chart_of_accounts (account_code, name_en, name_ar, account_type, is_system_account, is_active)
VALUES ('6070', 'Cash Short & Over', 'عجز وزيادة النقدية', 'EXPENSE', true, true)
ON CONFLICT (account_code) DO NOTHING;

ALTER TABLE daily_pos_sales ADD CONSTRAINT daily_sale_cash_variance_pair CHECK (
  (actual_cash_counted IS NULL AND cash_variance IS NULL)
  OR (actual_cash_counted IS NOT NULL AND actual_cash_counted >= 0 AND cash_variance IS NOT NULL));
ALTER TABLE daily_pos_sales ADD CONSTRAINT daily_sale_variance_note_required CHECK (
  cash_variance IS NULL OR cash_variance = 0 OR length(btrim(coalesce(variance_note, ''))) > 0);

ALTER TABLE cash_deposits ADD CONSTRAINT cash_deposit_amount_positive CHECK (amount > 0);
ALTER TABLE cash_deposits ADD CONSTRAINT cash_deposit_covered_range CHECK (
  covered_from_date IS NULL OR covered_to_date IS NULL OR covered_from_date <= covered_to_date);
ALTER TABLE cash_deposits ADD CONSTRAINT cash_deposit_status_fields CHECK (
  (status = 'SUBMITTED' AND verified_by_id IS NULL AND verified_at IS NULL AND rejection_reason IS NULL)
  OR (status = 'VERIFIED' AND verified_by_id IS NOT NULL AND verified_at IS NOT NULL AND rejection_reason IS NULL)
  OR (status = 'REJECTED' AND verified_by_id IS NOT NULL AND verified_at IS NOT NULL
      AND length(btrim(coalesce(rejection_reason, ''))) > 0));

CREATE OR REPLACE FUNCTION shehry_biz_guard_cash_deposits()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  shop_company BIGINT;
  sale_shop BIGINT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'SUBMITTED' THEN
      RAISE EXCEPTION 'reviewed cash deposit cannot be deleted' USING ERRCODE = '55000';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'SUBMITTED' THEN
      RAISE EXCEPTION 'cash deposit must be created as submitted' USING ERRCODE = '55000';
    END IF;
  ELSE
    IF OLD.status <> 'SUBMITTED' THEN
      RAISE EXCEPTION 'reviewed cash deposit cannot be updated' USING ERRCODE = '55000';
    END IF;
    IF NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.shop_id IS DISTINCT FROM OLD.shop_id
       OR NEW.submitted_by_id IS DISTINCT FROM OLD.submitted_by_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'cash deposit ownership cannot change' USING ERRCODE = '55000';
    END IF;
    IF NEW.status <> 'SUBMITTED' AND (NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.deposit_date IS DISTINCT FROM OLD.deposit_date
       OR NEW.slip_image_url IS DISTINCT FROM OLD.slip_image_url) THEN
      RAISE EXCEPTION 'cash deposit must be reviewed separately from edits' USING ERRCODE = '55000';
    END IF;
  END IF;
  SELECT company_id INTO shop_company FROM shops WHERE id = NEW.shop_id;
  IF shop_company IS DISTINCT FROM NEW.company_id THEN
    RAISE EXCEPTION 'cash deposit shop must belong to its company' USING ERRCODE = '23514';
  END IF;
  IF NEW.daily_sale_id IS NOT NULL THEN
    SELECT shop_id INTO sale_shop FROM daily_pos_sales WHERE id = NEW.daily_sale_id;
    IF sale_shop IS DISTINCT FROM NEW.shop_id THEN
      RAISE EXCEPTION 'cash deposit sale must belong to its shop' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cash_deposits_guard ON cash_deposits;
CREATE TRIGGER cash_deposits_guard
BEFORE INSERT OR UPDATE OR DELETE ON cash_deposits
FOR EACH ROW EXECUTE FUNCTION shehry_biz_guard_cash_deposits();