-- AlterTable
ALTER TABLE "users" ADD COLUMN     "allowed_company_id" BIGINT;

-- CreateIndex
CREATE INDEX "users_allowed_company_id_idx" ON "users"("allowed_company_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_allowed_company_id_fkey" FOREIGN KEY ("allowed_company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Seed the ACCOUNTANT role row idempotently (roles are data rows, not an enum).
INSERT INTO "roles" ("role_code", "role_name_en", "role_name_ar")
VALUES ('ACCOUNTANT', 'Accountant', 'محاسب')
ON CONFLICT ("role_code") DO NOTHING;

-- A company scope is only meaningful for ACCOUNTANT users.
CREATE OR REPLACE FUNCTION enforce_user_company_scope() RETURNS trigger AS $$
BEGIN
  IF NEW.allowed_company_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM roles WHERE id = NEW.role_id AND role_code = 'ACCOUNTANT'
  ) THEN
    RAISE EXCEPTION 'Company scope is only allowed for accountant users' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_company_scope_guard
BEFORE INSERT OR UPDATE OF allowed_company_id, role_id ON "users"
FOR EACH ROW EXECUTE FUNCTION enforce_user_company_scope();