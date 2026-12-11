-- CreateTable
CREATE TABLE "companies" (
    "id" BIGSERIAL NOT NULL,
    "company_slot" INTEGER NOT NULL,
    "company_code" VARCHAR(20) NOT NULL,
    "name_en" VARCHAR(200) NOT NULL,
    "name_ar" VARCHAR(200) NOT NULL,
    "vat_trn" CHAR(15) NOT NULL,
    "cr_number" VARCHAR(30) NOT NULL,
    "mhrsd_file_no" VARCHAR(50),
    "gosi_reg_no" VARCHAR(50),
    "logo_url" TEXT,
    "national_address_en" TEXT,
    "national_address_ar" TEXT,
    "zatca_csid" TEXT,
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" BIGSERIAL NOT NULL,
    "role_code" VARCHAR(50) NOT NULL,
    "role_name_en" VARCHAR(100) NOT NULL,
    "role_name_ar" VARCHAR(100) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" BIGSERIAL NOT NULL,
    "emp_id" BIGINT,
    "username" VARCHAR(100) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "full_name" VARCHAR(150) NOT NULL,
    "role_id" BIGINT NOT NULL,
    "preferred_lang" VARCHAR(5) NOT NULL DEFAULT 'en',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_categories" (
    "id" BIGSERIAL NOT NULL,
    "name_en" VARCHAR(100) NOT NULL,
    "name_ar" VARCHAR(100) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "shop_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_positions" (
    "id" BIGSERIAL NOT NULL,
    "name_en" VARCHAR(100) NOT NULL,
    "name_ar" VARCHAR(100) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "job_positions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "departments" (
    "id" BIGSERIAL NOT NULL,
    "name_en" VARCHAR(100) NOT NULL,
    "name_ar" VARCHAR(100) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "nationalities" (
    "id" BIGSERIAL NOT NULL,
    "name_en" VARCHAR(100) NOT NULL,
    "name_ar" VARCHAR(100) NOT NULL,
    "iso_code" VARCHAR(5),

    CONSTRAINT "nationalities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "banks" (
    "id" BIGSERIAL NOT NULL,
    "name_en" VARCHAR(150) NOT NULL,
    "name_ar" VARCHAR(150) NOT NULL,
    "wps_bank_code" VARCHAR(20),

    CONSTRAINT "banks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chart_of_accounts" (
    "id" BIGSERIAL NOT NULL,
    "account_code" VARCHAR(20) NOT NULL,
    "name_en" VARCHAR(150) NOT NULL,
    "name_ar" VARCHAR(150) NOT NULL,
    "account_type" VARCHAR(20) NOT NULL,
    "is_system_account" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "chart_of_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" BIGSERIAL NOT NULL,
    "name_en" VARCHAR(120) NOT NULL,
    "name_ar" VARCHAR(120) NOT NULL,
    "coa_account_id" BIGINT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shops" (
    "id" BIGSERIAL NOT NULL,
    "shop_code" VARCHAR(20) NOT NULL,
    "company_id" BIGINT NOT NULL,
    "name_en" VARCHAR(200) NOT NULL,
    "name_ar" VARCHAR(200) NOT NULL,
    "category_id" BIGINT NOT NULL,
    "photo_url" TEXT,
    "google_map_url" TEXT,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "settlement_type" VARCHAR(30) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_shop_assignments" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "shop_id" BIGINT NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_shop_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_budgets" (
    "id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "shop_id" BIGINT NOT NULL,
    "expense_category_id" BIGINT NOT NULL,
    "budget_month" DATE NOT NULL,
    "planned_amount" DECIMAL(15,2) NOT NULL DEFAULT 0.00,

    CONSTRAINT "shop_budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employees" (
    "id" BIGSERIAL NOT NULL,
    "emp_code" VARCHAR(20) NOT NULL,
    "shop_id" BIGINT NOT NULL,
    "name_en" VARCHAR(200) NOT NULL,
    "name_ar" VARCHAR(200) NOT NULL,
    "nationality_id" BIGINT NOT NULL,
    "job_position_id" BIGINT NOT NULL,
    "department_id" BIGINT,
    "email" VARCHAR(150),
    "phone_code" VARCHAR(10) NOT NULL DEFAULT '+966',
    "phone" VARCHAR(25) NOT NULL,
    "passport_address" TEXT,
    "passport_zip_code" VARCHAR(20),
    "photo_url" TEXT,
    "national_id_no" VARCHAR(20),
    "saudi_id_img_url" TEXT,
    "saudi_id_exp" DATE,
    "baladiya_img_url" TEXT,
    "baladiya_exp" DATE,
    "passport_no" VARCHAR(30),
    "passport_img_url" TEXT,
    "passport_exp" DATE,
    "bank_id" BIGINT,
    "bank_iban" VARCHAR(34),
    "payment_method" VARCHAR(20) NOT NULL DEFAULT 'WPS_BANK',
    "contract_type" VARCHAR(20) NOT NULL DEFAULT 'FIXED_TERM',
    "is_external" BOOLEAN NOT NULL DEFAULT false,
    "ext_employer_name" VARCHAR(200),
    "ext_employer_phone" VARCHAR(30),
    "care_of_details" VARCHAR(250),
    "care_of_phone" VARCHAR(30),
    "basic_salary" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "housing_allowance" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "transport_allowance" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "other_allowances" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "gosi_applicable" BOOLEAN NOT NULL DEFAULT true,
    "approval_status" VARCHAR(30) NOT NULL DEFAULT 'PENDING_ADMIN_APPROVAL',
    "rejection_reason" TEXT,
    "submitted_by" BIGINT NOT NULL,
    "approved_by" BIGINT,
    "approved_at" TIMESTAMP(3),
    "employment_status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_transfers" (
    "id" BIGSERIAL NOT NULL,
    "emp_id" BIGINT NOT NULL,
    "from_shop_id" BIGINT,
    "to_shop_id" BIGINT,
    "old_status" VARCHAR(20),
    "new_status" VARCHAR(20),
    "effective_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changed_by" BIGINT NOT NULL,
    "remarks" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" BIGSERIAL NOT NULL,
    "vehicle_code" VARCHAR(20) NOT NULL,
    "company_id" BIGINT NOT NULL,
    "shop_id" BIGINT,
    "driver_emp_id" BIGINT,
    "number_plate_en" VARCHAR(40) NOT NULL,
    "number_plate_ar" VARCHAR(40) NOT NULL,
    "istimara_doc_url" TEXT,
    "istimara_exp" DATE,
    "tameen_doc_url" TEXT,
    "tameen_exp" DATE,
    "fahas_doc_url" TEXT,
    "fahas_exp" DATE,
    "operating_card_doc_url" TEXT,
    "operating_card_exp" DATE,
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_mdr_rates" (
    "id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "card_type" VARCHAR(20) NOT NULL,
    "default_rate_pct" DECIMAL(6,3) NOT NULL,
    "vat_pct" DECIMAL(5,2) NOT NULL DEFAULT 15.00,
    "effective_from" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "card_mdr_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_pos_sales" (
    "id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "shop_id" BIGINT NOT NULL,
    "sale_date" DATE NOT NULL,
    "cash_amt" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "mada_gross" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "mada_rate_pct" DECIMAL(6,3) NOT NULL DEFAULT 0.000,
    "visa_gross" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "visa_rate_pct" DECIMAL(6,3) NOT NULL DEFAULT 0.000,
    "mc_gross" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "mc_rate_pct" DECIMAL(6,3) NOT NULL DEFAULT 0.000,
    "amex_gross" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "amex_rate_pct" DECIMAL(6,3) NOT NULL DEFAULT 0.000,
    "other_card_gross" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "other_rate_pct" DECIMAL(6,3) NOT NULL DEFAULT 0.000,
    "total_gross" DECIMAL(15,2) NOT NULL,
    "output_vat" DECIMAL(15,2) NOT NULL,
    "total_mdr_fee" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "mdr_input_vat" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "net_settlement" DECIMAL(15,2) NOT NULL,
    "z_report_pdf_url" TEXT,
    "is_locked" BOOLEAN NOT NULL DEFAULT false,
    "posted_by" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_pos_sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "suppliers" (
    "id" BIGSERIAL NOT NULL,
    "name_en" VARCHAR(200) NOT NULL,
    "name_ar" VARCHAR(200),
    "vat_trn" CHAR(15) NOT NULL,
    "phone" VARCHAR(30),
    "email" VARCHAR(150),
    "address" TEXT,
    "credit_days" INTEGER NOT NULL DEFAULT 0,
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_bills" (
    "id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "shop_id" BIGINT NOT NULL,
    "supplier_id" BIGINT NOT NULL,
    "qr_raw_tlv" TEXT,
    "bill_photo_url" TEXT,
    "bill_number" VARCHAR(80) NOT NULL,
    "bill_date" DATE NOT NULL,
    "due_date" DATE,
    "sales_person" VARCHAR(120),
    "supervisor" VARCHAR(120),
    "amount_excl_tax" DECIMAL(15,2) NOT NULL,
    "tax_amount" DECIMAL(15,2) NOT NULL,
    "total_amount" DECIMAL(15,2) NOT NULL,
    "payment_method" VARCHAR(20) NOT NULL,
    "paid_amount" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "balance_due" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "payment_status" VARCHAR(20) NOT NULL DEFAULT 'PAID',
    "is_locked" BOOLEAN NOT NULL DEFAULT false,
    "reversed_bill_id" BIGINT,
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_bills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_payments" (
    "id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "supplier_id" BIGINT NOT NULL,
    "purchase_bill_id" BIGINT NOT NULL,
    "payment_date" DATE NOT NULL,
    "amount_paid" DECIMAL(15,2) NOT NULL,
    "payment_method" VARCHAR(20) NOT NULL,
    "ref_no" VARCHAR(100),
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_expenses" (
    "id" BIGSERIAL NOT NULL,
    "expense_code" VARCHAR(20) NOT NULL,
    "company_id" BIGINT NOT NULL,
    "shop_id" BIGINT,
    "category_id" BIGINT NOT NULL,
    "emp_id" BIGINT,
    "vehicle_id" BIGINT,
    "ref_no" VARCHAR(100),
    "receipt_url" TEXT,
    "expense_date" DATE NOT NULL,
    "amount_excl_vat" DECIMAL(15,2) NOT NULL,
    "vat_amount" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "total_amount" DECIMAL(15,2) NOT NULL,
    "payment_method" VARCHAR(20) NOT NULL,
    "paid_by" VARCHAR(120),
    "remarks" TEXT,
    "is_locked" BOOLEAN NOT NULL DEFAULT false,
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partners" (
    "id" BIGSERIAL NOT NULL,
    "partner_code" VARCHAR(20) NOT NULL,
    "name_en" VARCHAR(200) NOT NULL,
    "name_ar" VARCHAR(200) NOT NULL,
    "national_id_no" VARCHAR(20),
    "phone_code" VARCHAR(10) NOT NULL DEFAULT '+966',
    "phone" VARCHAR(25) NOT NULL,
    "email" VARCHAR(150),
    "address" TEXT,
    "bank_id" BIGINT,
    "bank_iban" VARCHAR(34),
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_shop_links" (
    "id" BIGSERIAL NOT NULL,
    "partner_id" BIGINT NOT NULL,
    "shop_id" BIGINT NOT NULL,
    "settlement_type" VARCHAR(30) NOT NULL,
    "monthly_fixed_amount" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "partner_shop_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_transactions" (
    "id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "partner_id" BIGINT NOT NULL,
    "shop_id" BIGINT NOT NULL,
    "txn_type" VARCHAR(30) NOT NULL,
    "txn_month" DATE NOT NULL,
    "txn_date" DATE NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "payment_method" VARCHAR(20) NOT NULL,
    "ref_no" VARCHAR(100),
    "remarks" TEXT,
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_leaves" (
    "id" BIGSERIAL NOT NULL,
    "emp_id" BIGINT NOT NULL,
    "shop_id" BIGINT NOT NULL,
    "leave_date" DATE NOT NULL,
    "leave_type" VARCHAR(15) NOT NULL,
    "deduction_amount" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "remarks" TEXT,
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_leaves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salary_advances" (
    "id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "emp_id" BIGINT NOT NULL,
    "shop_id" BIGINT NOT NULL,
    "advance_date" DATE NOT NULL,
    "total_amount" DECIMAL(15,2) NOT NULL,
    "monthly_deduction" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "remaining_balance" DECIMAL(15,2) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'OPEN',
    "remarks" TEXT,
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salary_advances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_runs" (
    "id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "pay_month" DATE NOT NULL,
    "pay_date" DATE NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    "prepared_by" BIGINT NOT NULL,
    "approved_by" BIGINT,
    "approved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salary_slips" (
    "id" BIGSERIAL NOT NULL,
    "slip_no" VARCHAR(30) NOT NULL,
    "payroll_run_id" BIGINT NOT NULL,
    "company_id" BIGINT NOT NULL,
    "emp_id" BIGINT NOT NULL,
    "shop_id" BIGINT NOT NULL,
    "basic_salary" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "housing_allowance" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "transport_allowance" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "other_allowances" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "overtime_pay" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "gross_salary" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "gosi_deduction" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "unpaid_leave_deduction" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "advance_deduction" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "statutory_deduction_art91" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "other_deductions" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "total_deductions" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "net_salary" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "remaining_advance_snapshot" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "amount_in_words_en" TEXT,
    "amount_in_words_ar" TEXT,
    "payment_method" VARCHAR(20) NOT NULL,
    "ext_employer_snapshot" VARCHAR(250),
    "care_of_snapshot" VARCHAR(250),
    "slip_pdf_url" TEXT,

    CONSTRAINT "salary_slips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" BIGSERIAL NOT NULL,
    "voucher_no" VARCHAR(35) NOT NULL,
    "company_id" BIGINT NOT NULL,
    "entry_date" DATE NOT NULL,
    "ref_table" VARCHAR(50) NOT NULL,
    "ref_id" BIGINT NOT NULL,
    "description" TEXT,
    "is_reversal" BOOLEAN NOT NULL DEFAULT false,
    "reversed_entry_id" BIGINT,
    "is_locked" BOOLEAN NOT NULL DEFAULT true,
    "posted_by" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entry_lines" (
    "id" BIGSERIAL NOT NULL,
    "journal_entry_id" BIGINT NOT NULL,
    "account_id" BIGINT NOT NULL,
    "shop_id" BIGINT,
    "debit" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "credit" DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    "narration" TEXT,

    CONSTRAINT "journal_entry_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT,
    "table_name" VARCHAR(80) NOT NULL,
    "record_id" BIGINT NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "old_values_json" JSONB,
    "new_values_json" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "label_print_templates" (
    "id" BIGSERIAL NOT NULL,
    "template_code" VARCHAR(50) NOT NULL,
    "template_name" VARCHAR(150) NOT NULL,
    "page_width_mm" DECIMAL(6,2) NOT NULL DEFAULT 210.00,
    "page_height_mm" DECIMAL(6,2) NOT NULL DEFAULT 297.00,
    "cols_count" INTEGER NOT NULL DEFAULT 3,
    "rows_count" INTEGER NOT NULL DEFAULT 11,
    "label_width_mm" DECIMAL(6,2) NOT NULL DEFAULT 70.00,
    "label_height_mm" DECIMAL(6,2) NOT NULL DEFAULT 25.40,
    "margin_top_mm" DECIMAL(6,2) NOT NULL DEFAULT 8.80,
    "margin_bottom_mm" DECIMAL(6,2) NOT NULL DEFAULT 8.80,
    "margin_left_mm" DECIMAL(6,2) NOT NULL DEFAULT 0.00,
    "gap_horizontal_mm" DECIMAL(6,2) NOT NULL DEFAULT 0.00,
    "gap_vertical_mm" DECIMAL(6,2) NOT NULL DEFAULT 0.00,
    "offset_x_mm" DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    "offset_y_mm" DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    "is_default" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "label_print_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "id_card_templates" (
    "id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "template_name" VARCHAR(150) NOT NULL,
    "orientation" VARCHAR(15) NOT NULL DEFAULT 'PORTRAIT',
    "width_mm" DECIMAL(6,2) NOT NULL DEFAULT 54.00,
    "height_mm" DECIMAL(6,2) NOT NULL DEFAULT 85.60,
    "primary_color_hex" CHAR(7) NOT NULL DEFAULT '#0D47A1',
    "qr_format" VARCHAR(15) NOT NULL DEFAULT 'TEXT',
    "show_arabic_name" BOOLEAN NOT NULL DEFAULT false,
    "show_working_shop" BOOLEAN NOT NULL DEFAULT true,
    "show_job_title" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "id_card_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_id_card_logs" (
    "id" BIGSERIAL NOT NULL,
    "emp_id" BIGINT NOT NULL,
    "template_id" BIGINT NOT NULL,
    "card_serial_no" VARCHAR(40) NOT NULL,
    "qr_payload" TEXT NOT NULL,
    "print_mode" VARCHAR(20) NOT NULL,
    "print_reason" VARCHAR(20) NOT NULL,
    "printed_by" BIGINT NOT NULL,
    "printed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_id_card_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "companies_company_slot_key" ON "companies"("company_slot");

-- CreateIndex
CREATE UNIQUE INDEX "companies_company_code_key" ON "companies"("company_code");

-- CreateIndex
CREATE UNIQUE INDEX "companies_vat_trn_key" ON "companies"("vat_trn");

-- CreateIndex
CREATE UNIQUE INDEX "companies_cr_number_key" ON "companies"("cr_number");

-- CreateIndex
CREATE UNIQUE INDEX "roles_role_code_key" ON "roles"("role_code");

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "shop_categories_name_en_key" ON "shop_categories"("name_en");

-- CreateIndex
CREATE UNIQUE INDEX "job_positions_name_en_key" ON "job_positions"("name_en");

-- CreateIndex
CREATE UNIQUE INDEX "departments_name_en_key" ON "departments"("name_en");

-- CreateIndex
CREATE UNIQUE INDEX "nationalities_name_en_key" ON "nationalities"("name_en");

-- CreateIndex
CREATE UNIQUE INDEX "banks_name_en_key" ON "banks"("name_en");

-- CreateIndex
CREATE UNIQUE INDEX "chart_of_accounts_account_code_key" ON "chart_of_accounts"("account_code");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_name_en_key" ON "expense_categories"("name_en");

-- CreateIndex
CREATE UNIQUE INDEX "shops_shop_code_key" ON "shops"("shop_code");

-- CreateIndex
CREATE UNIQUE INDEX "user_shop_assignments_user_id_shop_id_key" ON "user_shop_assignments"("user_id", "shop_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_budgets_shop_id_expense_category_id_budget_month_key" ON "shop_budgets"("shop_id", "expense_category_id", "budget_month");

-- CreateIndex
CREATE UNIQUE INDEX "employees_emp_code_key" ON "employees"("emp_code");

-- CreateIndex
CREATE UNIQUE INDEX "employees_national_id_no_key" ON "employees"("national_id_no");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_vehicle_code_key" ON "vehicles"("vehicle_code");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_number_plate_en_key" ON "vehicles"("number_plate_en");

-- CreateIndex
CREATE UNIQUE INDEX "daily_pos_sales_shop_id_sale_date_key" ON "daily_pos_sales"("shop_id", "sale_date");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_vat_trn_key" ON "suppliers"("vat_trn");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_bills_supplier_id_bill_number_company_id_key" ON "purchase_bills"("supplier_id", "bill_number", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "company_expenses_expense_code_key" ON "company_expenses"("expense_code");

-- CreateIndex
CREATE UNIQUE INDEX "partners_partner_code_key" ON "partners"("partner_code");

-- CreateIndex
CREATE UNIQUE INDEX "partner_shop_links_partner_id_shop_id_key" ON "partner_shop_links"("partner_id", "shop_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_leaves_emp_id_leave_date_key" ON "employee_leaves"("emp_id", "leave_date");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_company_id_pay_month_key" ON "payroll_runs"("company_id", "pay_month");

-- CreateIndex
CREATE UNIQUE INDEX "salary_slips_slip_no_key" ON "salary_slips"("slip_no");

-- CreateIndex
CREATE UNIQUE INDEX "salary_slips_payroll_run_id_emp_id_key" ON "salary_slips"("payroll_run_id", "emp_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_voucher_no_key" ON "journal_entries"("voucher_no");

-- CreateIndex
CREATE UNIQUE INDEX "label_print_templates_template_code_key" ON "label_print_templates"("template_code");

-- CreateIndex
CREATE UNIQUE INDEX "employee_id_card_logs_card_serial_no_key" ON "employee_id_card_logs"("card_serial_no");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_coa_account_id_fkey" FOREIGN KEY ("coa_account_id") REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shops" ADD CONSTRAINT "shops_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shops" ADD CONSTRAINT "shops_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "shop_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_shop_assignments" ADD CONSTRAINT "user_shop_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_shop_assignments" ADD CONSTRAINT "user_shop_assignments_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_budgets" ADD CONSTRAINT "shop_budgets_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_budgets" ADD CONSTRAINT "shop_budgets_expense_category_id_fkey" FOREIGN KEY ("expense_category_id") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_nationality_id_fkey" FOREIGN KEY ("nationality_id") REFERENCES "nationalities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_job_position_id_fkey" FOREIGN KEY ("job_position_id") REFERENCES "job_positions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_bank_id_fkey" FOREIGN KEY ("bank_id") REFERENCES "banks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_driver_emp_id_fkey" FOREIGN KEY ("driver_emp_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_mdr_rates" ADD CONSTRAINT "card_mdr_rates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_pos_sales" ADD CONSTRAINT "daily_pos_sales_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_pos_sales" ADD CONSTRAINT "daily_pos_sales_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_bills" ADD CONSTRAINT "purchase_bills_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_bills" ADD CONSTRAINT "purchase_bills_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_bills" ADD CONSTRAINT "purchase_bills_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_purchase_bill_id_fkey" FOREIGN KEY ("purchase_bill_id") REFERENCES "purchase_bills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_expenses" ADD CONSTRAINT "company_expenses_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_expenses" ADD CONSTRAINT "company_expenses_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_expenses" ADD CONSTRAINT "company_expenses_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partners" ADD CONSTRAINT "partners_bank_id_fkey" FOREIGN KEY ("bank_id") REFERENCES "banks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_shop_links" ADD CONSTRAINT "partner_shop_links_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_shop_links" ADD CONSTRAINT "partner_shop_links_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leaves" ADD CONSTRAINT "employee_leaves_emp_id_fkey" FOREIGN KEY ("emp_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_emp_id_fkey" FOREIGN KEY ("emp_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_slips" ADD CONSTRAINT "salary_slips_payroll_run_id_fkey" FOREIGN KEY ("payroll_run_id") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_slips" ADD CONSTRAINT "salary_slips_emp_id_fkey" FOREIGN KEY ("emp_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "id_card_templates" ADD CONSTRAINT "id_card_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_id_card_logs" ADD CONSTRAINT "employee_id_card_logs_emp_id_fkey" FOREIGN KEY ("emp_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_id_card_logs" ADD CONSTRAINT "employee_id_card_logs_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "id_card_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
