# Shehry_Biz smoke test

Run this write-enabled suite only against a **disposable, migrated, seeded local database** with at least one empty VAT company slot. The app allows only two companies. Each run creates real records, uploads, and accounting entries; it does not delete them or change existing companies. Reset the disposable database and upload storage between runs to reclaim the slot. Do not point the suite at production.

Set `SMOKE_ADMIN_USER` and `SMOKE_ADMIN_PASS` in the PowerShell environment before running. `SMOKE_BASE_URL` defaults to `http://127.0.0.1:3000`. Start the app separately; Playwright does not start or reconfigure it. The suite uses the installed `@playwright/test` and Chromium. In a fresh checkout that does not have them, install the missing tooling first (`npm install --no-save --package-lock=false @playwright/test` and `npx playwright install chromium`, respectively).

Run from the repository root:

```powershell
npx playwright test --headed
npx playwright show-report .\e2e\playwright-report
```

The report shows six numbered stages, the exact failing step, and a screenshot on failure. Treat reports as local test data. This is one sequential scenario with no retries; a failed prerequisite stops dependent stages. Browser HTTP 5xx, uncaught exceptions, and console errors fail the suite; the login screen's expected anonymous `/api/auth/me` 401 is the only exception. RBAC API checks use the same browser session's request context so expected 403s are not masked as browser errors.

The suite uses browser forms where available. Credit customer creation, credit invoice creation/posting, receipt upload and party payment use real authenticated endpoints because this checkout has no forms for those actions. Setup adds approval rules to the newly created company only. A unique `[SMOKE]` tag goes on writable record labels, references, or notes. Generated codes, the vehicle's Saudi plate, and the fiscal period's required `YYYY-MM` name cannot include that prefix; those records are linked to the tagged company/shop.

**Purchase bills and Shop Manager RBAC:** In this checkout every `/api/bills` route uses `requireFinanceAccess()` (Admin/Accountant only; see `lib/auth.ts`). Step 4 checks this first. If the Shop Manager gets `200`, the test submits the bill and receipt through `/manager-bills`, and the Accountant endorses it. If the server returns `403`, the test confirms that bill list, create, receipt upload, and supplier lookup are all denied to the manager. It adds an `RBAC: purchase bill` annotation to the report, and the scoped Accountant submits the same `[SMOKE]` bill and receipt through `/bills` in step 5. The bill starts at `PENDING_ADMIN`, and the Admin still approves it and verifies its image. Any other status fails. The suite never impersonates a role or mocks a response.
