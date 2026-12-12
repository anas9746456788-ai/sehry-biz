-- CreateEnum
CREATE TYPE "SalesChannelType" AS ENUM ('OWN_COD', 'DELIVERY_APP', 'CORPORATE_CREDIT');

-- CreateEnum
CREATE TYPE "ChannelSettlementStatus" AS ENUM ('PENDING', 'PARTIAL', 'SETTLED');

-- CreateEnum
CREATE TYPE "ChannelSettlementType" AS ENUM ('COD_DRIVER_HANDOVER', 'DELIVERY_APP_PAYOUT', 'CREDIT_COLLECTION');

-- CreateEnum
CREATE TYPE "SettlementPaymentDestination" AS ENUM ('CASH_HAND', 'BANK');

-- AlterTable
ALTER TABLE "daily_pos_sales" ADD COLUMN     "channel_commission" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
ADD COLUMN     "channel_gross" DECIMAL(15,2) NOT NULL DEFAULT 0.00;

-- CreateTable
CREATE TABLE "sales_channels" (
    "id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "name_en" VARCHAR(150) NOT NULL,
    "name_ar" VARCHAR(150) NOT NULL,
    "channel_type" "SalesChannelType" NOT NULL,
    "commission_percent" DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    "settlement_days" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_sale_channel_breakdowns" (
    "id" BIGSERIAL NOT NULL,
    "daily_sale_id" BIGINT NOT NULL,
    "sales_channel_id" BIGINT NOT NULL,
    "gross_amount" DECIMAL(15,2) NOT NULL,
    "commission_rate_snapshot" DECIMAL(5,2) NOT NULL,
    "commission_amount" DECIMAL(15,2) NOT NULL,
    "net_receivable" DECIMAL(15,2) NOT NULL,
    "settled_amount" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "settlement_status" "ChannelSettlementStatus" NOT NULL DEFAULT 'PENDING',
    "driver_name" VARCHAR(150),
    "reference_note" VARCHAR(300),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "daily_sale_channel_breakdowns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "channel_settlements" (
    "id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "shop_id" BIGINT NOT NULL,
    "sales_channel_id" BIGINT NOT NULL,
    "settlement_type" "ChannelSettlementType" NOT NULL,
    "settlement_date" DATE NOT NULL,
    "gross_settled_amount" DECIMAL(15,2) NOT NULL,
    "fee_adjustment" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "net_received_amount" DECIMAL(15,2) NOT NULL,
    "payment_destination" "SettlementPaymentDestination" NOT NULL,
    "driver_or_ref_name" VARCHAR(150),
    "slip_image_url" TEXT,
    "recorded_by_id" BIGINT NOT NULL,
    "verified_by_id" BIGINT,
    "notes" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "channel_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "channel_settlement_allocations" (
    "id" BIGSERIAL NOT NULL,
    "channel_settlement_id" BIGINT NOT NULL,
    "channel_breakdown_id" BIGINT NOT NULL,
    "allocated_amount" DECIMAL(15,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_settlement_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sales_channels_company_id_is_active_idx" ON "sales_channels"("company_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "sales_channels_company_id_name_en_key" ON "sales_channels"("company_id", "name_en");

-- CreateIndex
CREATE INDEX "daily_sale_channel_breakdowns_settlement_status_idx" ON "daily_sale_channel_breakdowns"("settlement_status");

-- CreateIndex
CREATE UNIQUE INDEX "daily_sale_channel_breakdowns_daily_sale_id_sales_channel_i_key" ON "daily_sale_channel_breakdowns"("daily_sale_id", "sales_channel_id");

-- CreateIndex
CREATE INDEX "channel_settlements_company_id_settlement_date_idx" ON "channel_settlements"("company_id", "settlement_date");

-- CreateIndex
CREATE UNIQUE INDEX "channel_settlement_allocations_channel_settlement_id_channe_key" ON "channel_settlement_allocations"("channel_settlement_id", "channel_breakdown_id");

-- AddForeignKey
ALTER TABLE "sales_channels" ADD CONSTRAINT "sales_channels_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_sale_channel_breakdowns" ADD CONSTRAINT "daily_sale_channel_breakdowns_daily_sale_id_fkey" FOREIGN KEY ("daily_sale_id") REFERENCES "daily_pos_sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_sale_channel_breakdowns" ADD CONSTRAINT "daily_sale_channel_breakdowns_sales_channel_id_fkey" FOREIGN KEY ("sales_channel_id") REFERENCES "sales_channels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_settlements" ADD CONSTRAINT "channel_settlements_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_settlements" ADD CONSTRAINT "channel_settlements_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_settlements" ADD CONSTRAINT "channel_settlements_sales_channel_id_fkey" FOREIGN KEY ("sales_channel_id") REFERENCES "sales_channels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_settlements" ADD CONSTRAINT "channel_settlements_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_settlements" ADD CONSTRAINT "channel_settlements_verified_by_id_fkey" FOREIGN KEY ("verified_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_settlement_allocations" ADD CONSTRAINT "channel_settlement_allocations_channel_settlement_id_fkey" FOREIGN KEY ("channel_settlement_id") REFERENCES "channel_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_settlement_allocations" ADD CONSTRAINT "channel_settlement_allocations_channel_breakdown_id_fkey" FOREIGN KEY ("channel_breakdown_id") REFERENCES "daily_sale_channel_breakdowns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Integrity checks
ALTER TABLE "sales_channels" ADD CONSTRAINT "sales_channels_commission_range" CHECK ("commission_percent" >= 0 AND "commission_percent" <= 100);
ALTER TABLE "sales_channels" ADD CONSTRAINT "sales_channels_settlement_days_range" CHECK ("settlement_days" >= 0 AND "settlement_days" <= 365);
ALTER TABLE "daily_sale_channel_breakdowns" ADD CONSTRAINT "channel_breakdowns_amounts_valid" CHECK (
  "gross_amount" >= 0 AND "commission_amount" >= 0 AND "commission_rate_snapshot" >= 0 AND "commission_rate_snapshot" <= 100
  AND "net_receivable" = "gross_amount" - "commission_amount"
  AND "settled_amount" >= 0 AND "settled_amount" <= "net_receivable");
ALTER TABLE "channel_settlements" ADD CONSTRAINT "channel_settlements_amounts_valid" CHECK (
  "gross_settled_amount" > 0 AND "fee_adjustment" >= 0 AND "net_received_amount" >= 0
  AND "net_received_amount" = "gross_settled_amount" - "fee_adjustment");
ALTER TABLE "channel_settlement_allocations" ADD CONSTRAINT "channel_allocations_amount_positive" CHECK ("allocated_amount" > 0);

-- GL accounts required for channel postings (idempotent; existing accounts untouched)
INSERT INTO "chart_of_accounts" ("account_code", "name_en", "name_ar", "account_type", "is_system_account", "is_active") VALUES
  ('1050', 'COD Receivable', 'ذمم الدفع عند الاستلام', 'ASSET', TRUE, TRUE),
  ('1060', 'Delivery App Receivable', 'ذمم تطبيقات التوصيل', 'ASSET', TRUE, TRUE),
  ('1070', 'Corporate Credit Receivable', 'ذمم العملاء الآجلة', 'ASSET', TRUE, TRUE),
  ('5030', 'Delivery Commission Expense', 'مصروف عمولات التوصيل', 'COGS', TRUE, TRUE),
  ('6060', 'Settlement Fee Adjustment', 'تسويات رسوم التحصيل', 'EXPENSE', TRUE, TRUE)
ON CONFLICT ("account_code") DO NOTHING;

-- Breakdowns follow their parent sale's lock; once locked only settlement progress may advance.
CREATE OR REPLACE FUNCTION shehry_biz_lock_channel_breakdowns()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  locked BOOLEAN;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.daily_sale_id IS DISTINCT FROM NEW.daily_sale_id THEN
    RAISE EXCEPTION 'channel breakdown cannot move between sales' USING ERRCODE = '55000';
  END IF;
  SELECT is_locked INTO locked FROM daily_pos_sales
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.daily_sale_id ELSE NEW.daily_sale_id END;
  IF TG_OP = 'DELETE' THEN
    IF locked THEN
      RAISE EXCEPTION 'channel breakdown of a locked sale cannot be deleted' USING ERRCODE = '55000';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF locked THEN
      RAISE EXCEPTION 'channel breakdown cannot be added to a locked sale' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.settled_amount < OLD.settled_amount THEN
    RAISE EXCEPTION 'settled amount cannot decrease' USING ERRCODE = '55000';
  END IF;
  IF locked AND (to_jsonb(NEW) - 'settled_amount' - 'settlement_status' - 'updated_at')
       IS DISTINCT FROM (to_jsonb(OLD) - 'settled_amount' - 'settlement_status' - 'updated_at') THEN
    RAISE EXCEPTION 'channel breakdown of a locked sale cannot be changed' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS daily_sale_channel_breakdowns_locked_guard ON daily_sale_channel_breakdowns;
CREATE TRIGGER daily_sale_channel_breakdowns_locked_guard
BEFORE INSERT OR UPDATE OR DELETE ON daily_sale_channel_breakdowns
FOR EACH ROW EXECUTE FUNCTION shehry_biz_lock_channel_breakdowns();

-- Recorded settlements and their allocations are permanent financial records.
CREATE OR REPLACE FUNCTION shehry_biz_immutable_settlements()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'recorded settlements cannot be changed or deleted' USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS channel_settlements_immutable_guard ON channel_settlements;
CREATE TRIGGER channel_settlements_immutable_guard
BEFORE UPDATE OR DELETE ON channel_settlements
FOR EACH ROW EXECUTE FUNCTION shehry_biz_immutable_settlements();

DROP TRIGGER IF EXISTS channel_settlement_allocations_immutable_guard ON channel_settlement_allocations;
CREATE TRIGGER channel_settlement_allocations_immutable_guard
BEFORE UPDATE OR DELETE ON channel_settlement_allocations
FOR EACH ROW EXECUTE FUNCTION shehry_biz_immutable_settlements();
