-- Reuse and extend existing Supplier and Purchase Bill data without changing legacy rows.
ALTER TABLE "suppliers"
  ADD COLUMN IF NOT EXISTS "payment_terms_days" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS "opening_balance" DECIMAL(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "credit_limit" DECIMAL(15,2),
  ADD COLUMN IF NOT EXISTS "is_active" BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE "purchase_bills"
  ADD COLUMN IF NOT EXISTS "due_date" DATE,
  ADD COLUMN IF NOT EXISTS "paid_amount" DECIMAL(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "balance_due" DECIMAL(15,2) NOT NULL DEFAULT 0;

ALTER TABLE "purchase_bills" DISABLE TRIGGER USER;

UPDATE "purchase_bills"
SET "due_date" = COALESCE("due_date", "bill_date" + INTERVAL '30 days')
WHERE "due_date" IS NULL;

UPDATE "purchase_bills"
SET "paid_amount" = "total_amount",
    "balance_due" = 0
WHERE UPPER(COALESCE("payment_status", '')) = 'PAID'
  AND "paid_amount" = 0;

UPDATE "purchase_bills"
SET "paid_amount" = LEAST(GREATEST(COALESCE("paid_amount", 0), 0), "total_amount"),
    "balance_due" = GREATEST("total_amount" - LEAST(GREATEST(COALESCE("paid_amount", 0), 0), "total_amount"), 0);

UPDATE "purchase_bills"
SET "payment_status" =
  CASE
    WHEN "paid_amount" >= "total_amount" THEN 'PAID'
    WHEN "paid_amount" > 0 THEN 'PARTIAL'
    ELSE 'UNPAID'
  END
WHERE "payment_status" IS NULL
   OR UPPER("payment_status") NOT IN ('UNPAID', 'PARTIAL', 'PAID');

ALTER TABLE "purchase_bills" ENABLE TRIGGER USER;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BillPaymentStatus') THEN
    CREATE TYPE "BillPaymentStatus" AS ENUM ('UNPAID', 'PARTIAL', 'PAID');
  END IF;
END $$;

ALTER TABLE "purchase_bills"
  ALTER COLUMN "payment_status" DROP DEFAULT,
  ALTER COLUMN "payment_status" TYPE "BillPaymentStatus"
    USING UPPER("payment_status")::text::"BillPaymentStatus",
  ALTER COLUMN "payment_status" SET DEFAULT 'PAID';

CREATE TABLE IF NOT EXISTS "credit_customers" (
  "id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "code" VARCHAR(40) NOT NULL,
  "name_en" VARCHAR(200) NOT NULL,
  "name_ar" VARCHAR(200),
  "vat_trn" CHAR(15),
  "mobile" VARCHAR(30),
  "email" VARCHAR(150),
  "payment_terms_days" INTEGER NOT NULL DEFAULT 30,
  "credit_limit" DECIMAL(15,2),
  "opening_balance" DECIMAL(15,2) NOT NULL DEFAULT 0,
  "notes" VARCHAR(500),
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "credit_customers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "credit_customers_company_code_key" UNIQUE ("company_id", "code")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CreditInvoiceStatus') THEN
    CREATE TYPE "CreditInvoiceStatus" AS ENUM ('DRAFT', 'POSTED', 'PARTIAL', 'PAID', 'VOID');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PartyPaymentDirection') THEN
    CREATE TYPE "PartyPaymentDirection" AS ENUM ('OUTGOING_AP', 'INCOMING_AR');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PartyPaymentMethod') THEN
    CREATE TYPE "PartyPaymentMethod" AS ENUM ('CASH', 'BANK_TRANSFER', 'CARD', 'CHEQUE');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "credit_invoices" (
  "id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "shop_id" BIGINT NOT NULL,
  "credit_customer_id" BIGINT NOT NULL,
  "invoice_no" VARCHAR(60) NOT NULL,
  "invoice_date" DATE NOT NULL,
  "due_date" DATE NOT NULL,
  "description" VARCHAR(500),
  "subtotal" DECIMAL(15,2) NOT NULL,
  "vat_amount" DECIMAL(15,2) NOT NULL DEFAULT 0,
  "total_amount" DECIMAL(15,2) NOT NULL,
  "paid_amount" DECIMAL(15,2) NOT NULL DEFAULT 0,
  "status" "CreditInvoiceStatus" NOT NULL DEFAULT 'DRAFT',
  "attachment_url" TEXT,
  "created_by_id" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "credit_invoices_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "credit_invoices_shop_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "credit_invoices_customer_fkey" FOREIGN KEY ("credit_customer_id") REFERENCES "credit_customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "credit_invoices_user_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "credit_invoices_company_invoice_key" UNIQUE ("company_id", "invoice_no")
);

CREATE TABLE IF NOT EXISTS "party_payments" (
  "id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "shop_id" BIGINT,
  "direction" "PartyPaymentDirection" NOT NULL,
  "supplier_id" BIGINT,
  "credit_customer_id" BIGINT,
  "payment_date" DATE NOT NULL,
  "amount" DECIMAL(15,2) NOT NULL,
  "payment_method" "PartyPaymentMethod" NOT NULL,
  "reference_no" VARCHAR(100),
  "receipt_image_url" TEXT,
  "notes" VARCHAR(500),
  "recorded_by_id" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "party_payments_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "party_payments_shop_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "party_payments_supplier_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "party_payments_customer_fkey" FOREIGN KEY ("credit_customer_id") REFERENCES "credit_customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "party_payments_user_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "party_payment_allocations" (
  "id" BIGSERIAL PRIMARY KEY,
  "party_payment_id" BIGINT NOT NULL,
  "bill_id" BIGINT,
  "credit_invoice_id" BIGINT,
  "allocated_amount" DECIMAL(15,2) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "party_payment_allocations_payment_fkey" FOREIGN KEY ("party_payment_id") REFERENCES "party_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "party_payment_allocations_bill_fkey" FOREIGN KEY ("bill_id") REFERENCES "purchase_bills"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "party_payment_allocations_invoice_fkey" FOREIGN KEY ("credit_invoice_id") REFERENCES "credit_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "party_payment_allocations_unique" UNIQUE ("party_payment_id", "bill_id", "credit_invoice_id")
);

ALTER TABLE "purchase_bills" ADD CONSTRAINT "purchase_bill_paid_amount" CHECK ("paid_amount" >= 0 AND "paid_amount" <= "total_amount");
ALTER TABLE "credit_invoices" ADD CONSTRAINT "credit_invoice_paid_amount" CHECK ("paid_amount" >= 0 AND "paid_amount" <= "total_amount");
ALTER TABLE "credit_invoices" ADD CONSTRAINT "credit_invoice_totals" CHECK ("subtotal" >= 0 AND "vat_amount" >= 0 AND "total_amount" >= 0);
ALTER TABLE "party_payments" ADD CONSTRAINT "party_payment_amount" CHECK ("amount" > 0);
ALTER TABLE "party_payment_allocations" ADD CONSTRAINT "party_payment_allocation_target" CHECK ("bill_id" IS NOT NULL OR "credit_invoice_id" IS NOT NULL);
ALTER TABLE "party_payment_allocations" ADD CONSTRAINT "party_payment_allocation_amount" CHECK ("allocated_amount" > 0);

CREATE INDEX IF NOT EXISTS "credit_customers_company_id_is_active_idx" ON "credit_customers"("company_id", "is_active");
CREATE INDEX IF NOT EXISTS "credit_invoices_company_id_status_idx" ON "credit_invoices"("company_id", "status");
CREATE INDEX IF NOT EXISTS "party_payments_company_id_payment_date_idx" ON "party_payments"("company_id", "payment_date");

INSERT INTO "chart_of_accounts" ("account_code", "name_en", "name_ar", "account_type", "is_system_account")
VALUES
  ('1070', 'Accounts Receivable (A/R)', 'ذمم العملاء الآجلة (A/R)', 'ASSET', TRUE),
  ('2010', 'Accounts Payable (A/P)', 'ذمم الموردين الدائنة (A/P)', 'LIABILITY', TRUE)
ON CONFLICT ("account_code") DO UPDATE SET
  "name_en" = EXCLUDED."name_en",
  "name_ar" = EXCLUDED."name_ar",
  "account_type" = EXCLUDED."account_type",
  "is_system_account" = TRUE;
