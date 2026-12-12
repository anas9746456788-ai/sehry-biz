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

Do not overwrite `prisma/schema.prisma`, upgrade Prisma, or rerun `create-next-app`.
