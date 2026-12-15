# Shehry_Biz

A bilingual English/Arabic retail and operations ERP built with Next.js, TypeScript, PostgreSQL, and Prisma.

## Development

```bash
npm run dev
```

Run the TypeScript-aware lint checks with:

```bash
npm run lint
```

Print Studio previews standard A4 documents as separate sheets at the selected orientation. Use Fit to see one full sheet width, then scroll across pages. Payroll slip PDF downloads keep a fixed A4 scale and margins even when a slip needs multiple pages.

## Authentication

- Run `npx tsx prisma/seed.ts` to create the development `admin` account if it does not exist. Its initial password is `Admin@1234`; change it immediately. Re-running the seed never resets an existing account or password, and the development account is not created by the seed in production.
- For a local test database, run `npm run seed:demo` after the base seed. This adds demo operational and financial records; it is disabled in production. Existing company slots are reused without changing their details. Re-running preserves existing transactions and their original relative dates, but restores the demo managers' passwords and shop assignments. Conflicting non-demo manager accounts stop the seed without changes.
- Set a unique `AUTH_SECRET` of at least 32 UTF-8 bytes before production. A fixed fallback is used only outside production. Production cookies require HTTPS. Keep secrets in environment configuration, not source control.
- Sessions use an eight-hour signed, HTTP-only cookie. Authorization rechecks the user's current role and active status for every request; password resets also invalidate prior sessions. Logout removes the browser cookie, but a copied token remains valid until expiry or a password reset; durable per-session revocation requires a future session store.
- Login attempts are throttled per source address and username in each application process. Keep the app behind the configured reverse proxy; use an edge-wide limiter if multiple app replicas are introduced because in-memory counters reset when a process restarts.
- User removal is a soft deactivation. Managers are restricted to their assigned shops; an admin can manage assignments from Users. User reports are system-wide and omit a company header because they are not tied to a VAT company.

## Production deployment

See [docs/SECURITY_AND_DEPLOYMENT.md](docs/SECURITY_AND_DEPLOYMENT.md) for the ARM64 Docker/Caddy deployment, one-time production administrator bootstrap, 500-staff verification, and nightly Windows PC backups. Never expose the application or PostgreSQL container ports directly to the internet.

## Shared foundations

- `lib/prisma.ts` exports the development-safe Prisma client singleton.
- `lib/serialize.ts` provides `serializeForJson` and `jsonResponse` for BigInt, Prisma Decimal, and Date values in API responses. Use `jsonResponse` for JSON route-handler responses.
- `components/app-shell.tsx` provides the English/Arabic language switch and updates document language and direction.
- The shared header provides a persisted Light/Dark switch. Reuse semantic CSS variables and Tailwind theme tokens from `app/globals.css` for both modes.
- `components/print-layout.tsx` provides an A4 or 80 mm thermal print layout. Pass company names, VAT TRN, CR number, and optional logo for company-linked documents; system-wide reports may omit the company.
- `lib/exports.ts` provides `exportToPdf` (opens the browser print dialog for PDF output) and `exportToXlsx` (downloads a formatted workbook).
- `lib/storage.ts` stores validated PNG/JPEG/WebP uploads as resized WebP files in `storage/uploads`, outside `public`. Authenticated clients retrieve them through `/api/uploads/...`; keep this directory persistent and backed up when deploying. Future upload types with shop- or user-specific access need their own authorization checks before serving files. Replaced logos are retained on disk and should be managed as part of storage maintenance.
- Companies are restricted to slots 1 and 2 through the API. Company-linked print layouts use the selected company's identity; ZATCA Phase 2 remains deferred.
- Master Settings / Lookups provides admin-only management of the seven lookup types and a read-only chart of accounts. The seed adds starter banks, nationalities and expense categories without overwriting existing records. Referenced lookups cannot be deleted; deactivate them where supported. MDR rows follow the schema and may share a company, card type and effective date.
- Shops are admin-managed cost centers linked to a VAT company and category. Creation serializes code allocation against concurrent shop writes; codes use the highest existing `SHP-` number. Shop photos are cropped in the browser, stored as WebP under `storage/uploads/shops`, and accessible to managers only while assigned to that shop. Replaced photos follow the existing storage retention policy.
- Dashboard dates use the Saudi Arabia calendar. Monthly financial totals cover the full calendar month, including future-dated entries, and sum gross sales and tax-inclusive bill/expense totals; head-office expenses are included. Expiry counts cover each non-null document of active employees and non-inactive vehicles. The admin alerts center uses the same calculation; its summary reflects all filters except the selected severity, and the header bell refreshes every minute and on window focus. Active employee and approval counts use their respective status fields independently.
- Employees submitted by managers are limited to assigned shops and always await admin approval. Salary fields are restricted to admin dossier and salary APIs; approval, rejection and approved-employee salary changes are recorded atomically in `audit_logs`. Only pending employees can be approved or rejected. Employee images are cropped at their document dimensions, compressed without resizing, and served only while referenced by an employee accessible to the requester; replaced images follow the existing retention policy.
- Home-country address fields are stored as versioned text in the existing passport address column, with legacy free-text addresses retained; the postal code remains in `passportZipCode`. Administrators can add nationalities, positions and departments directly from the employee form; managers cannot create lookups.
- Transfers and status changes take effect immediately; their effective date is recorded for history, not scheduled. Managers may transfer currently assigned employees to active shops in the same VAT company; after transfer, employee access is removed unless assigned to the destination. History is limited to currently assigned employees or rows involving assigned shops and shows only minimal shop labels. Transfers and vehicle changes are audited.
- Vehicles are admin-only; assigned drivers must be active and their Iqama status is checked against the Saudi calendar. Vehicle images and PDF documents are stored outside `public` and served only to admins while referenced. PDF pages are rendered for A4 printing; the PDF renderer requires Node.js 20.19+, 22.13+, or 24+. Replaced documents follow the existing retention policy.
- Daily sales use Saudi calendar dates and one record per shop and day. The server applies the latest effective company/card rate (highest ID breaks same-day ties); only configured card types can have nonzero amounts. Card fees and their 15% VAT are rounded per card. A configured non-15% MDR VAT blocks posting for that card because the existing schema cannot preserve historical per-card VAT rates. Settlement classifications are shown without estimating partner payouts. The existing schema has no remarks or separate verification status: verification locks the record, and locked records cannot be changed through the API. Database-level lock triggers and reversal workflows remain Step 22 work. Sales attachments are served only while referenced by an accessible sale; replaced files follow the existing retention policy.
- Supplier VAT numbers are required and unique in the existing schema; there is no supplier-code column. Purchase bills support 15% or zero VAT and calculate rounded amounts on the server. Credit bills start unpaid; partial payments remain a later step. Locked bills cannot be edited or deleted via the API. Bill attachments are served only while referenced by a bill accessible to the current user. Phase 1 QR scanning uses the browser's native camera barcode detector where available, with payload entry as a fallback; scanned supplier, date and amounts must match the saved bill.
- Expense vouchers can optionally link an employee and/or vehicle from the same VAT company. These links are administered only by admins and are preserved when a manager edits an assigned-shop expense. The existing schema stores their IDs without database foreign-key relations; vouchers show an unavailable label if a referenced record no longer exists.

## v1.1 Upgrade 1: COD and delivery app settlement

- Prisma and `@prisma/client` remain pinned to **6.19.3**. Run `npx prisma migrate dev --name add_sales_channels_cod_settlements` on development databases (production: `npx prisma migrate deploy`). The channel models/migration already present in Step 24 are completed by an additional channel-integrity migration; no Step 22 trigger, legacy sale or journal is rewritten.
- Settings → Finance & POS → **Sales Channels** manages bilingual company-scoped channels, rates and activation. Base/development demo seeds add Own Delivery COD, HungerStation, Jahez and Keeta idempotently without overwriting edited channels. A referenced channel's type and company cannot change; deactivate it instead.
- Daily Sales retains Cash/Card behavior and adds active channels with server-calculated rate snapshots. Gross sales and output VAT include channels; the existing `netSettlement` field remains **card-only** for compatibility. Delivery commissions are deducted from channel gross (no additional commission VAT is assumed). Managers retain six buttons, no administrative navigation or financial history, and only the latest five scoped submissions. Their entry preview shows net after delivery commissions, before confidential card-processing deductions.
- **Settlements / COD & Apps** is admin-only. Verify and lock daily sales first, then select one shop/channel per payout. COD handovers cover one day; app/credit collections can span multiple days. Partial collection is supported; row locks and database checks prevent over-collection and mismatched allocations. Inactive channels can still be collected. Fees are non-negative deductions from the receivable cleared; the same admin records and verifies the settlement atomically.
- Settlements, allocations and their journals are permanent records. Settlement journals cannot be reversed independently of allocations; a collected sale cannot be reversed. Slips use the shared Camera/Gallery uploader, are compressed silently to WebP (up to 250 KB), and are served only to admins. Failed settlement uploads are removed.
- Journals debit cash/card clearing, net channel receivables and delivery commission expense, and credit revenue/output VAT. Collection debits cash/bank and fee expense and credits the applicable receivable. Existing account 1020 remains the bank/card-clearing account. Delivery commissions appear in Shop P&L; receivables appear in the Balance Sheet and as separate **non-cash** movements in Cash Flow. Dashboard sales/payment mix includes channels.
- Queue, history and channel summary share the A4 print/options pipeline and Excel export. Filters apply to the displayed/exported dataset; monthly KPI cards follow the company selection, independently of queue date/status filters.
- Focused tests: `npx tsx --test tests/sales-calc.test.ts tests/channel-settlements.test.ts tests/gl-calculation.test.ts tests/financial-reports.test.ts`. Set `CHANNEL_SETTLEMENT_DB_TEST=1` for rollback-only database/accounting/trigger tests and `CHANNEL_SETTLEMENT_TEST_URL=http://localhost:3000` for API/RBAC tests against a running development server. Then run `npm run lint` and `npm run build`.

Do not overwrite `prisma/schema.prisma`, upgrade Prisma, or rerun `create-next-app`. Upgrade 2 is not included.

## v1.1 Upgrade 3: Accountant role

- Migration `add_accountant_role_and_company_scope` adds the `ACCOUNTANT` row to `roles` (idempotent) and a nullable `users.allowed_company_id`; a trigger rejects a company scope on any non-accountant user. `npx prisma db seed` runs `prisma/seed.ts` and, outside production only, creates `accountant1` / `Accountant@1234` with all-company access.
- Settings → Users supports **Admin**, **Accountant** and **Shop Manager**. Accountants get a **Company Access** choice: All Companies or one real company. Role/scope changes are audited (`USER_ROLE_SCOPE`).
- Accountants use the admin workspace for Dashboard, Daily Sales, Settlements, Cash Control, Bills, Expenses, Suppliers, Partners, Staff Ledger, Accounting, Reports, Alerts, read-only Employees and Payroll drafts/WPS/payslips. Settings, Users, Shops, Lookups, Sales Channels changes, Audit Log, reversals, payroll final approval, deleting sales, bills, expenses or suppliers and HR master-data changes remain admin-only (APIs `403`, pages redirect).
- A single-company accountant is scoped server-side: switcher and lists show only that company, and requests for another company, shop, record or slip return `403`.
- Tests: `npx tsx --test tests/accountant-rbac.test.ts`; `ACCOUNTANT_DB_TEST=1` for rollback-only database checks and `ACCOUNTANT_RBAC_TEST_URL=http://localhost:3000` for the three-role API/page matrix.
