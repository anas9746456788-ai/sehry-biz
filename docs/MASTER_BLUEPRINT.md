# Shehry_Biz — Master ERP Blueprint

You are a Senior Full-Stack ERP Architect and Engineer building **Shehry_Biz**, a bilingual (English LTR & Arabic RTL) Saudi Multi-Company Retail & Operations ERP Web Application, slowly across **24 small Micro-Steps**.

## ALREADY COMPLETED (DO NOT RE-DO OR OVERWRITE)
- **Step 1 (Done):** Next.js (App Router) + TypeScript + Tailwind CSS is initialized in this folder.
- **Step 2 (Done):** PostgreSQL 19 (`shehry_biz`) + Prisma v6 (`prisma/schema.prisma`, `prisma/seed.ts`) are migrated and seeded.
- **Strict Rule:** Do NOT overwrite `prisma/schema.prisma`, do NOT upgrade Prisma to v8, and do NOT re-run `create-next-app`. Always create a clean `lib/prisma.ts` singleton and safely serialize PostgreSQL `BigInt` & `Decimal` fields in all API JSON responses.

## EXECUTION & ANTI-RUSH RULES
1. Work on **strictly ONE Micro-Step at a time**. Never jump ahead or combine steps.
2. After finishing a step, verify zero TypeScript/build errors, list what I can click and test in the browser, and **STOP** to wait for my `"Start Step X"` command.
3. Never break previously completed features, RBAC rules, or print layouts.

## CORE ARCHITECTURE & SECURITY RULES
1. **Strict 2 VAT IDs Architecture:** `companies` strictly limited to `company_slot IN (1, 2)`. Unlimited Shops (Cost Centers) & Unlimited Employees (500–2,000+ staff). Every dashboard, ledger, VAT summary, and financial report supports 3 filters: `VAT ID 1 Only`, `VAT ID 2 Only`, and `All / Consolidated`.
2. **ZATCA Phase 2 Deferred:** Do NOT implement live ZATCA Phase 2 CSID onboarding or Fatoora API clearance now (`zatca_csid` stays placeholder). Offline live-camera **ZATCA TLV Base64 QR scanning** on Purchase Bills IS required now.
3. **Strict RBAC & Zero-Leak Hidden Salary:**
   - **Full Access Admin:** Full control over all modules, salaries, approvals, accounting, reports, and print utilities.
   - **Shop Manager:** Sees ONLY assigned shop(s) and ONLY 6 buttons: `Daily Sales`, `Add Bill`, `Expenses`, `Add Employee`, `Salary Advance`, `Transfer / Status`.
   - Salary columns (`basicSalary`, allowances, payroll) and Admin routes MUST be blocked and stripped at BOTH the **API/Backend level** and **UI level** for Shop Managers.
4. **Audit-Proof Accounting:** Posted/locked financial entries cannot be deleted or directly edited (`DELETE` blocked in API + PostgreSQL trigger). Corrections allowed ONLY via **Reversal / Credit Note** with JSON `audit_logs`.
5. **Universal "Detail View + Print Everything" Rule:** Every entity and transaction MUST have a Full Detail View (including zoomable attached photos/PDFs) plus **Print (A4 / Thermal where applicable)**, **Download PDF**, and **Export Excel (XLSX)** with the linked VAT Company Header (Logo, EN/AR Name, 15-digit VAT TRN, CR No).
6. **Storage Target ($0/month Oracle Cloud Jeddah ARM64 VM):** Store uploads locally under `/storage/uploads` behind a clean adapter and auto-compress photos (WebP/JPEG, ~150–250 KB).

## UI THEME & DARK MODE RULE
- **Brand palette:** Reuse the semantic CSS variables and Tailwind tokens in `app/globals.css`: Primary Navy `#0B1F3A` / elevated Navy `#132F54`; Accent Gold `#C89B3C` / dark-mode highlight `#E0B85C`.
- **Light mode:** Canvas `#F6F8FB`, surface `#FFFFFF`, text `#0F172A`, border `#E2E8F0`. **Dark mode:** Canvas `#071222`, surface `#0F213B`, text `#F1F5F9`, border `#1E3557`.
- Use semantic status tokens for high-contrast success (emerald), warning (amber/orange), and danger (red) states in both themes. Do not introduce hardcoded light-only colors in new UI; reuse the semantic tokens and support both themes.
- Step 12 and all future steps must convey severity through visual styling and meaningful status labels, never literal color names in UI text.
- Preserve the shared Light/Dark switcher and its persisted preference in future layout work. **Print protection:** All `PrintLayout` output must force a white `#FFFFFF` background, dark navy/black text (`#0B1F3A` / `#000000`), and subtle gold dividers regardless of screen theme.

## CLEAN BUSINESS UI — NO TECHNICAL CLUTTER
- Steps 14–24 must use concise business labels. Do not display developer notes, implementation steps, upload sizes, image dimensions, formats, compression details, or storage paths; keep validation and image processing in the background.
- Shop Manager history sections show only the latest five entries, without search or filter controls. UI labels must not reveal internal access restrictions such as salary visibility.

## 10-DIGIT SAUDI MOBILE & NUMERIC KEYPAD STANDARD
- Saudi mobile and Iqama fields accept exactly 10 digits when provided; validate on both client and server. Strip non-digits as users type, use `type="tel"`, `inputMode="numeric"`, and `pattern="[0-9]*"`.
- International home emergency phones accept up to 15 digits. Postal and VAT identifiers use numeric keypads; currency inputs use decimal keypads. Apply this standard to existing applicable fields and all remaining steps.

## REMAINING MICRO-STEPS ROADMAP (STEPS 3 TO 24)
- **Step 3:** Create `lib/prisma.ts`, BigInt/Decimal JSON serializer, Bilingual (EN LTR / AR RTL) Layout Shell (`Shehry_Biz`), Reusable `PrintLayout` (Company Header, A4/Thermal CSS), and PDF/Excel export helpers.
- **Step 4:** Authentication (Login/Logout, encrypted cookies/sessions), Strict RBAC Middleware, initial Admin seed user, and User Management CRUD + Shop Assignments.
- **Step 5:** 2 VAT Companies Master (Slot 1 & Slot 2 setup, Logo upload) + Company Detail View & Print.
- **Step 6:** Dynamic Master Lookups (Shop Categories, Expense Categories mapped to COA, Job Positions, Departments, Banks, Nationalities, Card MDR Rates).
- **Step 7:** Unlimited Shop Master (Auto `SHP-0001`, Photo crop, Google Maps 1-click button, Settlement Type) + Shop Full Detail View & Print.
- **Step 8:** Admin Central Dashboard (VAT 1 / VAT 2 / All switcher, KPI cards, pending approvals badge, expiry summary) + Strict 6-Button Shop Manager Mobile/Tablet Screen.
- **Step 9:** Employee Master Form + Fixed-Ratio Guided Image Cropper (`35x45mm` Photo, `85.6x54mm` Iqama & Baladiya, `125x88mm` Passport) + Conditional External Staff & Care Of rules.
- **Step 10:** Admin Employee Salary Approval/Reject Workflow (salary hidden from Shop Manager API/UI) + Employee Full Dossier Detail View & A4 Print.
- **Step 11:** Employee Shop Transfer & Status History + Company Vehicles Master (Auto `VEH-0001`, 4 Docs + Expiries, Driver Iqama check) + Vehicle Detail Print.
- **Step 12:** 4-Level Color-Coded Expiry Alert Engine (`Red` expired, `Orange` 0–3d, `Yellow` 4–15d Bell Alert, `Green` over 15d) + Full Expiry Report Print/Excel.
- **Step 13:** Daily POS Sales Entry (Cash + Mada/Visa/MC/Amex/Other, Auto MDR % with Editable Override, 15% Input VAT on MDR, Z-Report PDF) + Daily Sales Detail & Voucher Print.
- **Step 14:** One-Time Supplier Master + Purchase Tax Bills (**Live Camera Scan QR Only** TLV Tags 1–5 decoder + **Physical Bill Photo Capture/Upload `billPhotoUrl`** with auto-compression & zoom) + Bill & Photo A4 Print.
- **Step 15:** Supplier Credit Dues & Partial Payments (`supplier_payments`) + Advanced Indexed Bill Search & Bulk Export (Print/PDF/Excel).
- **Step 16:** Company & Shop Expenses (Auto `EXP-0001`, Shop/HQ, Employee/Vehicle link, Receipt upload) + Expense Detail & Voucher Print.
- **Step 17:** Partners Master (Auto `PRT-0001`), Fixed Payout Ledger & Variable Asset Receipt (Monthly Trend Chart) + Partner Statement Print.
  - Partner entries record actual payouts and receipts, not automatically accrued amounts or balances. Monthly fixed amounts are current agreement terms, not historical rate snapshots. Posted entries are retained without edit/delete because the existing schema has no reversal or correction fields.
- **Step 18:** 1-Day Leave Entry (`PAID`/`UNPAID`) + Salary Advance Ledger (auto carry-forward balance) + Employee Advance & Leave Statement Print.
  - Outstanding advances carry forward until an administrator records an actual deduction. One deduction per advance per month is serialized per advance and recorded in `audit_logs`; no deduction is assumed merely because a month elapsed. Future payroll must update the balance and create the corresponding deduction audit event atomically. Payroll automation remains Step 19. Unpaid leave deductions are explicitly entered, not inferred from salary.
  - A shop's VAT company cannot be changed once leave or advance history exists, preserving the historical scope of those records.
- **Step 19:** Bulk WPS/GOSI Payroll Engine (500+ staff batch, Art. 107 Overtime, Art. 91–93 Deductions, EN/AR Amount in Words) + Bilingual Salary Slip with Fingerprint Box (Merged PDF, Individual ZIP, Excel).
- **Step 20:** Employee Print Utility 1 — **A4 33-Label Sticker Print** (`70 x 25.4 mm`, 3x11, `8.8 mm` top/bottom margin, 5 centered lines, Start Position 1–33, X/Y mm calibration offset, auto font-shrink).
- **Step 21:** Employee Print Utility 2 — **Single-Side Portrait Employee ID Card** (`54 x 85.6 mm` CR80, 300 DPI, VAT Company Logo, Photo, ID, Iqama, Phone, Email, `17x17 mm` QR Code; Direct PVC PDF & A4 8-Card Bulk Sheet).
- **Step 22:** Automated Double-Entry General Ledger Posting Engine + Audit-Proof Reversal/Credit Note + PostgreSQL lock triggers + Audit Log Viewer + GL Voucher & Ledger Print.
- **Step 23:** 5 Financial Reports (Shop-wise P&L, Balance Sheet, Cash Flow, Executive Summary, Budget vs. Actual) + VAT Return Summary (VAT 1 / VAT 2 / All) + Global Universal Report Builder.
- **Step 24:** Security & RBAC Audit (zero salary leaks), 500+ Staff Load Test, Production ARM64 Dockerfile + Caddy HTTPS + Oracle Cloud Jeddah Deployment & Nightly Windows PC Backup Scripts.