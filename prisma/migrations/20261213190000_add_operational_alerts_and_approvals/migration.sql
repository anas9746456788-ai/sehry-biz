DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ApprovalStatus') THEN
    CREATE TYPE "ApprovalStatus" AS ENUM ('APPROVED','PENDING_ACCOUNTANT','PENDING_ADMIN','REJECTED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ApprovalModule') THEN
    CREATE TYPE "ApprovalModule" AS ENUM ('EXPENSE','PURCHASE_BILL','PARTY_PAYMENT','CREDIT_LIMIT_OVERRIDE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ApprovalRequestStatus') THEN
    CREATE TYPE "ApprovalRequestStatus" AS ENUM ('PENDING_ACCOUNTANT','PENDING_ADMIN','APPROVED','REJECTED','CANCELLED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ApprovalAction') THEN
    CREATE TYPE "ApprovalAction" AS ENUM ('SUBMITTED','ACCOUNTANT_ENDORSED','ADMIN_APPROVED','REJECTED','CANCELLED');
  END IF;
END $$;

ALTER TABLE "company_expenses"
  ADD COLUMN IF NOT EXISTS "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'APPROVED';
ALTER TABLE "purchase_bills"
  ADD COLUMN IF NOT EXISTS "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'APPROVED';
ALTER TABLE "party_payments"
  ADD COLUMN IF NOT EXISTS "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'APPROVED';

CREATE TABLE IF NOT EXISTS "operational_alert_rules" (
  "id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "cash_variance_threshold" DECIMAL(15,2) NOT NULL DEFAULT 50.00,
  "cod_pending_max_hours" INTEGER NOT NULL DEFAULT 24,
  "deposit_verify_max_hours" INTEGER NOT NULL DEFAULT 48,
  "missing_sales_alert_enabled" BOOLEAN NOT NULL DEFAULT TRUE,
  "overdue_bill_alert_days" INTEGER NOT NULL DEFAULT 0,
  "updated_by_id" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "operational_alert_rules_company_key" UNIQUE ("company_id"),
  CONSTRAINT "operational_alert_rules_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "operational_alert_rules_user_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "operational_alert_rules_thresholds" CHECK ("cash_variance_threshold" >= 0 AND "cod_pending_max_hours" >= 0 AND "deposit_verify_max_hours" >= 0 AND "overdue_bill_alert_days" >= 0)
);

CREATE TABLE IF NOT EXISTS "approval_workflow_rules" (
  "id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "module" "ApprovalModule" NOT NULL,
  "min_amount_threshold" DECIMAL(15,2) NOT NULL DEFAULT 0,
  "require_accountant_step" BOOLEAN NOT NULL DEFAULT TRUE,
  "require_admin_step" BOOLEAN NOT NULL DEFAULT TRUE,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "approval_workflow_rules_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "approval_workflow_rules_company_module_key" UNIQUE ("company_id","module"),
  CONSTRAINT "approval_workflow_rules_threshold" CHECK ("min_amount_threshold" >= 0)
);

CREATE TABLE IF NOT EXISTS "approval_requests" (
  "id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "shop_id" BIGINT,
  "module" "ApprovalModule" NOT NULL,
  "record_id" BIGINT NOT NULL,
  "amount" DECIMAL(15,2) NOT NULL,
  "summary_text" VARCHAR(500) NOT NULL,
  "requested_by_id" BIGINT NOT NULL,
  "status" "ApprovalRequestStatus" NOT NULL DEFAULT 'PENDING_ACCOUNTANT',
  "current_step" INTEGER NOT NULL DEFAULT 1,
  "accountant_reviewed_by_id" BIGINT,
  "accountant_reviewed_at" TIMESTAMP(3),
  "admin_decided_by_id" BIGINT,
  "admin_decided_at" TIMESTAMP(3),
  "rejection_reason" VARCHAR(500),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "approval_requests_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "approval_requests_shop_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "approval_requests_requested_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "approval_requests_accountant_fkey" FOREIGN KEY ("accountant_reviewed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "approval_requests_admin_fkey" FOREIGN KEY ("admin_decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "approval_requests_amount" CHECK ("amount" >= 0)
);

CREATE INDEX IF NOT EXISTS "approval_requests_company_id_status_idx" ON "approval_requests"("company_id","status");
CREATE INDEX IF NOT EXISTS "approval_requests_module_record_id_idx" ON "approval_requests"("module","record_id");

CREATE TABLE IF NOT EXISTS "approval_action_logs" (
  "id" BIGSERIAL PRIMARY KEY,
  "request_id" BIGINT NOT NULL,
  "actor_id" BIGINT NOT NULL,
  "actor_role_code" VARCHAR(50) NOT NULL,
  "action" "ApprovalAction" NOT NULL,
  "comment" VARCHAR(500),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "approval_action_logs_request_fkey" FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_action_logs_actor_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "approval_action_logs_request_id_created_at_idx" ON "approval_action_logs"("request_id","created_at");
