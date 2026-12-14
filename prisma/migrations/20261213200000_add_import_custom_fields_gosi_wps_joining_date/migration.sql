ALTER TABLE "employees"
  ADD COLUMN IF NOT EXISTS "joining_date" DATE,
  ADD COLUMN IF NOT EXISTS "is_saudi_national" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "gosi_wage_override" DECIMAL(15,2),
  ADD COLUMN IF NOT EXISTS "gosi_excluded" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "bank_short_code" VARCHAR(20);

ALTER TABLE "salary_slips"
  ADD COLUMN IF NOT EXISTS "gosi_wage_base" DECIMAL(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "gosi_employee_share" DECIMAL(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "gosi_employer_share" DECIMAL(15,2) NOT NULL DEFAULT 0;

ALTER TABLE "suppliers" ALTER COLUMN "credit_days" SET DEFAULT 30;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'WpsBankFormat') THEN
    CREATE TYPE "WpsBankFormat" AS ENUM ('MUDAD_STANDARD','AL_RAJHI','SNB_ALAHLI','RIYAD_BANK','ALINMA');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CustomFieldEntityType') THEN
    CREATE TYPE "CustomFieldEntityType" AS ENUM ('EMPLOYEE','SHOP','SUPPLIER','CREDIT_CUSTOMER','BILL','EXPENSE','CREDIT_INVOICE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CustomFieldType') THEN
    CREATE TYPE "CustomFieldType" AS ENUM ('TEXT','NUMBER','DATE','SELECT','BOOLEAN');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DataImportType') THEN
    CREATE TYPE "DataImportType" AS ENUM ('EMPLOYEES','SUPPLIERS','CREDIT_CUSTOMERS','OPENING_BALANCES');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DataImportStatus') THEN
    CREATE TYPE "DataImportStatus" AS ENUM ('PREVIEWED','COMPLETED','FAILED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "company_payroll_configs" (
  "id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "saudi_employee_gosi_rate" DECIMAL(5,2) NOT NULL DEFAULT 9.75,
  "saudi_employer_gosi_rate" DECIMAL(5,2) NOT NULL DEFAULT 11.75,
  "non_saudi_employer_gosi_rate" DECIMAL(5,2) NOT NULL DEFAULT 2.00,
  "gosi_wage_cap" DECIMAL(15,2) NOT NULL DEFAULT 45000.00,
  "default_wps_bank_format" "WpsBankFormat" NOT NULL DEFAULT 'MUDAD_STANDARD',
  "wps_establishment_id" VARCHAR(30),
  "wps_payer_iban" VARCHAR(24),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "company_payroll_configs_company_key" UNIQUE ("company_id"),
  CONSTRAINT "company_payroll_configs_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "company_payroll_configs_rates" CHECK ("saudi_employee_gosi_rate" >= 0 AND "saudi_employer_gosi_rate" >= 0 AND "non_saudi_employer_gosi_rate" >= 0 AND "gosi_wage_cap" >= 0),
  CONSTRAINT "company_payroll_configs_payer_iban" CHECK ("wps_payer_iban" IS NULL OR "wps_payer_iban" ~ '^SA[0-9A-Z]{22}$')
);

CREATE TABLE IF NOT EXISTS "custom_field_definitions" (
  "id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "entity_type" "CustomFieldEntityType" NOT NULL,
  "field_key" VARCHAR(80) NOT NULL,
  "label_en" VARCHAR(150) NOT NULL,
  "label_ar" VARCHAR(150) NOT NULL,
  "field_type" "CustomFieldType" NOT NULL,
  "options_json" JSONB,
  "is_required" BOOLEAN NOT NULL DEFAULT FALSE,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "custom_field_definitions_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "custom_field_definitions_unique" UNIQUE ("company_id","entity_type","field_key")
);

CREATE INDEX IF NOT EXISTS "custom_field_definitions_company_entity_active_idx" ON "custom_field_definitions"("company_id","entity_type","is_active");

CREATE TABLE IF NOT EXISTS "custom_field_values" (
  "id" BIGSERIAL PRIMARY KEY,
  "definition_id" BIGINT NOT NULL,
  "entity_type" "CustomFieldEntityType" NOT NULL,
  "entity_id" VARCHAR(80) NOT NULL,
  "value_text" VARCHAR(2000),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "custom_field_values_definition_fkey" FOREIGN KEY ("definition_id") REFERENCES "custom_field_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "custom_field_values_unique" UNIQUE ("definition_id","entity_id")
);

CREATE INDEX IF NOT EXISTS "custom_field_values_entity_idx" ON "custom_field_values"("entity_type","entity_id");

CREATE TABLE IF NOT EXISTS "data_import_jobs" (
  "id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "import_type" "DataImportType" NOT NULL,
  "file_name" VARCHAR(255) NOT NULL,
  "total_rows" INTEGER NOT NULL,
  "imported_rows" INTEGER NOT NULL DEFAULT 0,
  "skipped_rows" INTEGER NOT NULL DEFAULT 0,
  "status" "DataImportStatus" NOT NULL DEFAULT 'PREVIEWED',
  "error_summary_json" JSONB,
  "imported_by_id" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "data_import_jobs_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "data_import_jobs_user_fkey" FOREIGN KEY ("imported_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "data_import_jobs_company_created_idx" ON "data_import_jobs"("company_id","created_at");

INSERT INTO "chart_of_accounts" ("account_code","name_en","name_ar","account_type","is_system_account")
VALUES
  ('6081','GOSI Employer Contribution Expense','مصروف اشتراك صاحب العمل في التأمينات الاجتماعية','EXPENSE',TRUE)
ON CONFLICT ("account_code") DO UPDATE SET
  "name_en"=EXCLUDED."name_en",
  "name_ar"=EXCLUDED."name_ar",
  "account_type"=EXCLUDED."account_type",
  "is_system_account"=TRUE;
