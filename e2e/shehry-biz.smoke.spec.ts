import { randomBytes, randomInt } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import {
  blockedPage, button, chooseFirst, denied, field, heading, json, login, logout,
  post, jsonFor, submit, verifyImage, visit, watchPage,
  type Credentials, type RecordId,
} from "./smoke-support";

type Company = RecordId & { companySlot: 1 | 2; nameEn: string; logoUrl: string };
type Shop = RecordId & { nameEn: string; photoUrl: string };
type Employee = RecordId & { nameEn: string; empCode: string };
type Approval = RecordId & { module: string; recordId: string; status: string };
type Bill = RecordId & { billPhotoUrl: string; billNumber: string; approvalStatus: string };

const corePages = [
  ["/", "Overview", ["/api/dashboard/admin"]],
  ["/companies", "Companies (2 VAT IDs)", ["/api/companies"], "/settings/lookups"],
  ["/shops", "Shops", ["/api/shops", "/api/lookups/shop-categories"]],
  ["/suppliers", "Suppliers", ["/api/suppliers"]],
  ["/employees", "Employees", ["/api/employees"]],
  ["/vehicles", "Vehicles", ["/api/vehicles"]],
  ["/sales", "Daily Sales & POS Settlement", ["/api/sales", "/api/sales/options"]],
  ["/bills", "Purchase Bills", ["/api/bills", "/api/bills/options"]],
  ["/expenses", "Expenses", ["/api/expenses", "/api/expenses/options"]],
  ["/approvals", "Approvals", ["/api/approvals"]],
  ["/cash-control", "Cash Control & Deposits", ["/api/cash-deposits"]],
  ["/receivables-payables", "Payables & Receivables", ["/api/receivables-payables", "/api/party-payments"]],
  ["/payroll", "Payroll", ["/api/payroll", "/api/payroll/options"]],
  ["/accounting", "General ledger", ["/api/accounting"]],
  ["/reports", "Financial Reports", ["/api/reports"]],
  ["/users", "User management", ["/api/users"], "/settings/lookups?section=users"],
] satisfies [string, string, string[], string?][];

function get<T>(page: Page, url: string) {
  return page.request.get(url).then(json<T>);
}

test("Shehry_Biz: admin, shop manager, and accountant smoke", async ({ page }) => {
  const username = process.env.SMOKE_ADMIN_USER;
  const password = process.env.SMOKE_ADMIN_PASS;
  if (!username || !password) throw new Error("Set SMOKE_ADMIN_USER and SMOKE_ADMIN_PASS before running this write-enabled smoke test.");
  const admin = { username, password };
  const cleanPage = watchPage(page);
  const run = randomBytes(5).toString("hex");
  const tag = (label: string) => `[SMOKE] ${label} ${run}`;
  const digits = String(randomInt(100_000_000, 1_000_000_000));
  const vat = (suffix: string) => `3000${digits}${suffix}3`;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  const month = day.slice(0, 7);
  const monthStart = `${month}-01`;
  const monthEnd = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const png = await sharp({
    create: { width: 96, height: 72, channels: 3, background: "#245b86" },
  }).png().toBuffer();
  const image = (label: string) => ({ name: `${tag(label)}.png`, mimeType: "image/png", buffer: png });

  async function withUpload<T>(path: string, upload: string, save: ReturnType<typeof button>) {
    const [uploaded, created] = await Promise.all([jsonFor<T>(page, upload, "POST"), submit<T>(page, path, save)]);
    return { created, uploaded };
  }

  async function createBill(path: "/manager-bills" | "/bills", shopId: string, supplierId: string, approvalStatus: string) {
    await visit(page, path, ["/api/bills", "/api/bills/options", "/api/suppliers"]);
    if (path === "/bills") await button(page, "Add bill").click();
    const form = page.locator("form").filter({ has: page.getByRole("heading", { name: "Add bill", exact: true }) });
    await field(form, "Shop").selectOption(shopId);
    // Finance users get a "+ Add" supplier button inside the same label.
    await form.getByRole("combobox", { name: /^Supplier\b/ }).selectOption(supplierId);
    await field(form, "Bill number").fill(tag("Bill"));
    await field(form, "Bill date").fill(day);
    await field(form, "Amount").fill("57.50");
    await field(form, "Payment method").selectOption("CREDIT");
    await form.locator("input[type=file]").setInputFiles(image("Bill receipt"));
    const { created, uploaded } = await withUpload<Bill>("/api/bills", "/api/bills/upload", button(form, "Save"));
    expect(uploaded).toMatchObject({ id: created.id, billNumber: tag("Bill"), approvalStatus });
    return uploaded;
  }

  try {
    await test.step("1. Admin login and all 16 core pages", async () => {
      await login(page, admin, "FULL_ACCESS_ADMIN");
      for (const [path, title, endpoints, destination] of corePages) {
        await test.step(title, async () => {
          await visit(page, path, endpoints, destination);
          await heading(page, title);
          cleanPage();
        });
      }
    });

    const { company, shop, bank, supplier, customer, employee } = await test.step("2. Create master data and upload logo and shop photo", async () => {
      const existing = await get<Company[]>(page, "/api/companies");
      expect(existing.length, "Use a disposable seeded database with a free company slot; no existing company will be overwritten.").toBeLessThan(2);
      const slot = existing.some((c) => c.companySlot === 1) ? 2 : 1;

      const company = await test.step("Company and logo", async () => {
        await visit(page, "/companies", ["/api/companies"], "/settings/lookups");
        const slotCard = page.locator("article").filter({ has: page.getByRole("heading", { name: `Company ${slot}`, exact: true }) });
        await button(slotCard, "Add company").click();
        const form = page.locator("form");
        await heading(page, `Add Company ${slot}`);
        await field(form, "Company code").fill(`SMK${run.slice(0, 6).toUpperCase()}`);
        await field(form, "English name").fill(tag("Company"));
        await field(form, "Arabic name").fill(tag("Company"));
        await field(form, "VAT TRN (15 digits)").fill(vat("0"));
        await field(form, "CR number").fill(tag("CR"));
        await form.locator("input[type=file]").setInputFiles(image("Logo"));
        const [withLogo, created] = await Promise.all([
          jsonFor<Company>(page, /^\/api\/companies\/\d+\/logo$/, "POST"),
          submit<Company>(page, "/api/companies", form.locator("button[type=submit]")),
        ]);
        expect(withLogo).toMatchObject({ id: created.id, nameEn: tag("Company"), companySlot: slot });
        await verifyImage(page, withLogo.logoUrl);
        return withLogo;
      });

      const shop = await test.step("Shop and photo", async () => {
        await visit(page, "/shops", ["/api/shops", "/api/lookups/shop-categories"]);
        await button(page, "Add shop").click();
        const form = page.locator("form");
        await field(form, "VAT company").selectOption(company.id);
        await chooseFirst(field(form, "Category"));
        await field(form, "English name").fill(tag("Shop"));
        await field(form, "Arabic name").fill(tag("Shop"));
        await form.locator("input[type=file]").setInputFiles(image("Shop photo"));
        const [withPhoto, created] = await Promise.all([
          jsonFor<Shop>(page, /^\/api\/shops\/\d+\/photo$/, "POST"),
          submit<Shop>(page, "/api/shops", form.locator("button[type=submit]")),
        ]);
        expect(withPhoto).toMatchObject({ id: created.id, nameEn: tag("Shop"), companyId: company.id });
        await verifyImage(page, withPhoto.photoUrl);
        return withPhoto;
      });

      const bank = await test.step("Bank account", async () => {
        await visit(page, "/settings/lookups");
        const bankAccounts = button(page, "Bank Accounts");
        await Promise.all([jsonFor(page, "/api/bank-accounts"), bankAccounts.click()]);
        await field(page, "Company").selectOption(company.id);
        await field(page, "Account name (English)").fill(tag("Bank account"));
        await field(page, "Account name (Arabic)").fill(tag("Bank account"));
        await field(page, "Bank").fill(tag("Test bank"));
        await field(page, "Account number").fill(digits);
        await field(page, "IBAN").fill(`SA0380000000${digits.padStart(12, "0")}`);
        await field(page, "Opening balance").fill("0");
        await field(page, "Opening date").fill(day);
        const account = await submit<RecordId>(page, "/api/bank-accounts", button(page, "Create"));
        expect(account).toMatchObject({ companyId: company.id, nameEn: tag("Bank account") });
        return account;
      });

      const supplier = await test.step("Supplier", async () => {
        await visit(page, "/suppliers", ["/api/suppliers"]);
        await button(page, "Add supplier").click();
        const form = page.locator("form");
        await field(form, "English name").fill(tag("Supplier"));
        await field(form, "Arabic name").fill(tag("Supplier"));
        await field(form, "VAT number").fill(vat("1"));
        const row = await submit<RecordId>(page, "/api/suppliers", button(form, "Save"));
        expect(row).toMatchObject({ nameEn: tag("Supplier") });
        return row;
      });

      const customer = await test.step("Credit customer (API)", async () => {
        const row = await post<RecordId>(page, "/api/credit-customers", {
          companyId: company.id, code: tag("Customer"), nameEn: tag("Customer"), nameAr: tag("Customer"),
          creditLimit: "1000", paymentTermsDays: 30,
        });
        expect(row).toMatchObject({ companyId: company.id, nameEn: tag("Customer") });
        return row;
      });

      const employee = await test.step("Employee", async () => {
        await visit(page, "/employees/new", ["/api/employees/options", "/api/employees/preview-code"]);
        const form = page.locator("form");
        await field(form, "Shop").selectOption(shop.id);
        await field(form, "English name").fill(tag("Employee"));
        await field(form, "Arabic name").fill(tag("Employee"));
        await field(form, "Nationality").click();
        await form.getByRole("listbox").getByRole("option").first().click();
        await chooseFirst(field(form, "Job position"));
        await field(form, "Mobile").fill(`05${digits.slice(0, 8)}`);
        await field(form, "Joining date").fill(monthStart);
        const row = await submit<Employee>(page, "/api/employees", button(form, "Save"));
        expect(row).toMatchObject({ shopId: shop.id, nameEn: tag("Employee"), approvalStatus: "PENDING_ADMIN_APPROVAL" });
        await expect(page).toHaveURL(/\/employees$/);
        await visit(page, `/employees/${row.id}`, [`/api/employees/${row.id}`]);
        await button(page, "Approve").click();
        const approval = page.getByRole("dialog");
        await field(approval, "Basic salary *").fill("2500");
        await field(approval, "GOSI applicable").uncheck();
        expect(await submit(page, `/api/employees/${row.id}/approve`, button(approval, "Confirm Approve")))
          .toMatchObject({ approvalStatus: "APPROVED", employmentStatus: "ACTIVE" });
        await expect(approval).not.toBeVisible();
        return row;
      });

      await test.step("Vehicle assigned to smoke shop and employee", async () => {
        await visit(page, "/vehicles", ["/api/vehicles"]);
        await button(page, "Add vehicle").click();
        const form = page.locator("form");
        await field(form, "VAT company").selectOption(company.id);
        await field(form, "Shop").selectOption(shop.id);
        await field(form, "Driver").selectOption(employee.id);
        const plate = digits.slice(0, 4);
        await field(form, "Digits").fill(plate);
        for (const [index, letter] of [..."ABD"].entries()) await field(form, String(index + 1)).fill(letter);
        const row = await submit<RecordId>(page, "/api/vehicles", button(form, "Save"));
        expect(row).toMatchObject({ companyId: company.id, shopId: shop.id, driverEmpId: employee.id, numberPlateEn: `${plate} ABD` });
      });
      return { company, shop, bank, supplier, customer, employee };
    });

    const { accountant, manager } = await test.step("3. Create scoped users and approval rules for the smoke company", async () => {
      const rule = { isActive: true, minAmountThreshold: "0", requireAccountantStep: true, requireAdminStep: true };
      expect(await post(page, "/api/operational-settings", {
        companyId: company.id, approvalRules: { PURCHASE_BILL: rule, EXPENSE: rule },
      })).toEqual({ saved: true });

      await visit(page, "/users", ["/api/users"], "/settings/lookups?section=users");
      async function create(role: "ACCOUNTANT" | "SHOP_MANAGER", label: string): Promise<Credentials> {
        const credentials = { username: tag(label.toLowerCase()), password: randomBytes(24).toString("base64url") };
        await button(page, "Add user").click();
        const dialog = page.getByRole("dialog");
        await field(dialog, "Role").selectOption(role);
        if (role === "ACCOUNTANT") {
          await field(dialog, "Company Access").selectOption(company.id);
        } else {
          const option = dialog.locator(`#manager-employees option[value^="${employee.empCode} "]`);
          await expect(option).toHaveCount(1);
          const label = await option.getAttribute("value");
          if (!label) throw new Error("Smoke employee missing from manager selection");
          await field(dialog, "Select Shop Manager / Employee").fill(label);
          await expect(dialog.getByRole("checkbox", { name: new RegExp(run) })).toBeChecked();
        }
        await field(dialog, "Username").fill(credentials.username);
        await field(dialog, "Full name").fill(tag(label));
        await field(dialog, "Password").fill(credentials.password);
        await field(dialog, "Preferred language").selectOption("en");
        const user = await submit<RecordId>(page, "/api/users", button(dialog, "Save"));
        expect(user).toMatchObject({ fullName: tag(label), role: { roleCode: role } });
        await expect(dialog).not.toBeVisible();
        return credentials;
      }
      return { accountant: await create("ACCOUNTANT", "Accountant"), manager: await create("SHOP_MANAGER", "Shop Manager") };
    });

    const { sale, managerBill, expense } = await test.step("4. Shop Manager RBAC, daily sale, expense, and purchase bill", async () => {
      await logout(page);
      await login(page, manager, "SHOP_MANAGER");
      for (const path of ["/accounting", "/users", "/payroll"]) {
        await blockedPage(page, path);
        await denied(page, `/api${path}`);
      }
      const dashboard = await get<{ shops: RecordId[] }>(page, "/api/dashboard/manager");
      expect(dashboard.shops.map(({ id }) => id)).toEqual([shop.id]);

      const sale = await test.step("Daily sale with Z-report image", async () => {
        await visit(page, "/manager-sales", ["/api/sales", "/api/sales/options"]);
        const form = page.locator("form").filter({ has: page.getByRole("heading", { name: "New daily sale", exact: true }) });
        await field(form, "Shop").selectOption(shop.id);
        await field(form, "Sale date").fill(day);
        await field(form, "Cash (SAR)").fill("115");
        await field(form, "Actual cash counted (SAR)").fill("114");
        await field(form, "Variance note").fill(tag("Daily sale"));
        await form.locator("input[type=file]").setInputFiles(image("Z-report"));
        const { created, uploaded } = await withUpload<RecordId & { zReportPdfUrl: string }>("/api/sales", "/api/sales/upload-zreport", button(form, "Save sale"));
        expect(uploaded).toMatchObject({ id: created.id, shopId: shop.id, totalGross: expect.stringMatching(/^115(?:\.0+)?$/) });
        return uploaded;
      });

      const expense = await test.step("Expense with attachment", async () => {
        await visit(page, "/manager-expenses", ["/api/expenses", "/api/expenses/options"]);
        const form = page.locator("form");
        await field(form, "Shop").selectOption(shop.id);
        await chooseFirst(field(form, "Category"));
        await field(form, "Expense date").fill(day);
        await field(form, "Amount (SAR)").fill("23");
        await field(form, "Reference").fill(tag("Expense"));
        await field(form, "Remarks").fill(tag("Expense"));
        await form.locator("input[type=file]:not([capture])").setInputFiles(image("Expense receipt"));
        const { created, uploaded } = await withUpload<RecordId & { receiptUrl: string; expenseCode: string }>("/api/expenses", "/api/expenses/upload", button(form, "Save"));
        expect(uploaded).toMatchObject({ id: created.id, remarks: tag("Expense"), approvalStatus: "PENDING_ACCOUNTANT" });
        return uploaded;
      });

      // lib/auth.ts requireFinanceAccess() rejects SHOP_MANAGER on every /api/bills route, so the
      // manager bill screen only works if the server grants that access.
      const billAccess = (await page.request.get("/api/bills")).status();
      if (billAccess === 200) {
        return { sale, expense, managerBill: await test.step("Purchase bill with receipt image", () =>
          createBill("/manager-bills", shop.id, supplier.id, "PENDING_ACCOUNTANT")) };
      }
      await test.step("Purchase bill APIs are finance-only: manager create/upload is denied", async () => {
        expect(billAccess, "GET /api/bills as Shop Manager").toBe(403);
        const headers = { Origin: new URL(page.url()).origin };
        const create = await page.request.post("/api/bills", { headers, data: {
          shopId: shop.id, supplierId: supplier.id, billNumber: tag("Denied bill"), billDate: day,
          amount: "57.50", basis: "GROSS", taxable: true, paymentMethod: "CREDIT", qrRawTlv: "",
        } });
        expect(create.status(), "POST /api/bills as Shop Manager").toBe(403);
        const upload = await page.request.post("/api/bills/upload", { headers, multipart: { billId: "1", file: image("Denied bill receipt") } });
        expect(upload.status(), "POST /api/bills/upload as Shop Manager").toBe(403);
        await denied(page, "/api/suppliers");
        test.info().annotations.push({
          type: "RBAC: purchase bill",
          description: "The server returns 403 to Shop Managers on /api/bills, so the scoped Accountant submits the [SMOKE] bill and receipt in step 5.",
        });
      });
      return { sale, expense, managerBill: undefined };
    });

    await test.step("5. Accountant endorsement, Admin approval, and finance checks", async () => {
      await logout(page);
      const session = await login(page, accountant, "ACCOUNTANT");
      expect(session.companyScopeId).toBe(company.id);
      await blockedPage(page, "/users");
      await denied(page, "/api/users");
      expect((await get<Company[]>(page, "/api/companies")).map(({ id }) => id)).toEqual([company.id]);
      const bill = managerBill ?? await test.step("Accountant submits the purchase bill with receipt image (manager is denied bills)", () =>
        createBill("/bills", shop.id, supplier.id, "PENDING_ADMIN"));
      await visit(page, "/approvals", ["/api/approvals"]);
      const approvals = await get<{ rows: Approval[] }>(page, `/api/approvals?companyId=${company.id}`);
      const targets = [
        { module: "PURCHASE_BILL", recordId: bill.id, text: `Purchase bill ${tag("Bill")}`, status: managerBill ? "PENDING_ACCOUNTANT" : "PENDING_ADMIN" },
        { module: "EXPENSE", recordId: expense.id, text: `Expense ${expense.expenseCode}`, status: "PENDING_ACCOUNTANT" },
      ].map((target) => {
        const approval = approvals.rows.find((row) => row.module === target.module && row.recordId === target.recordId);
        if (!approval) throw new Error(`Missing approval for ${target.text}`);
        expect(approval.status).toBe(target.status);
        return { ...target, id: approval.id };
      });

      await test.step("Accountant endorses this run's manager-submitted items", async () => {
        for (const { text, id, status } of targets) {
          await denied(page, `/api/approvals/${id}/approve`, "POST");
          if (status !== "PENDING_ACCOUNTANT") continue;
          const row = page.getByRole("row").filter({ has: page.getByRole("cell", { name: text, exact: true }) });
          await button(row, "PENDING_ACCOUNTANT").click();
          expect(await submit(page, `/api/approvals/${id}/endorse`, button(page, "Endorse"))).toMatchObject({ status: "PENDING_ADMIN" });
          await expect(button(row, "PENDING_ADMIN")).toBeVisible();
        }
      });

      const invoice = await test.step("Accountant creates and posts a credit invoice (API)", async () => {
        const draft = await post<RecordId>(page, "/api/credit-invoices", {
          companyId: company.id, shopId: shop.id, creditCustomerId: customer.id,
          invoiceNo: tag("Invoice"), invoiceDate: day, dueDate: day, subtotal: "100", vatAmount: "15", description: tag("Invoice"),
        });
        expect(draft).toMatchObject({ status: "DRAFT", invoiceNo: tag("Invoice") });
        expect(await post(page, `/api/credit-invoices/${draft.id}/post`, {})).toMatchObject({ status: "POSTED", id: draft.id });
        return draft;
      });

      await logout(page);
      await login(page, admin, "FULL_ACCESS_ADMIN");
      await visit(page, "/approvals", ["/api/approvals"]);
      await test.step("Admin approves endorsed items and opens the uploaded images", async () => {
        for (const { text, id } of targets) {
          const row = page.getByRole("row").filter({ has: page.getByRole("cell", { name: text, exact: true }) });
          await button(row, "PENDING_ADMIN").click();
          expect(await submit(page, `/api/approvals/${id}/approve`, button(page, "Final Approve"))).toMatchObject({ status: "APPROVED" });
          await expect(button(row, "APPROVED")).toBeVisible();
        }
        for (const url of [sale.zReportPdfUrl, bill.billPhotoUrl, expense.receiptUrl]) await verifyImage(page, url);
      });

      await test.step("Admin records and allocates a party payment with receipt (API)", async () => {
        const { url } = await json<{ url: string }>(await page.request.post("/api/party-payments/upload", {
          multipart: { companyId: company.id, file: image("Payment receipt") },
          headers: { Origin: new URL(page.url()).origin },
        }));
        const payment = await post<RecordId>(page, "/api/party-payments", {
          companyId: company.id, shopId: shop.id, creditCustomerId: customer.id, direction: "INCOMING_AR",
          paymentDate: day, amount: "40", paymentMethod: "CASH", referenceNo: tag("Payment"), receiptImageUrl: url,
          allocations: [{ creditInvoiceId: invoice.id, allocatedAmount: "40" }],
        });
        expect(payment).toMatchObject({ approvalStatus: "APPROVED", referenceNo: tag("Payment"), receiptImageUrl: url });
        await verifyImage(page, url);
      });

      await test.step("Bank Reconciliation opens and lists the smoke account", async () => {
        await visit(page, "/accounting", ["/api/accounting"]);
        const [reconciliations, accounts] = await Promise.all([
          jsonFor(page, "/api/bank-reconciliations"), jsonFor(page, "/api/bank-accounts"),
          page.getByRole("tab", { name: "Bank Reconciliation", exact: true }).click(),
        ]);
        expect(reconciliations).toEqual(expect.any(Array));
        expect(accounts).toEqual(expect.arrayContaining([expect.objectContaining({ id: bank.id })]));
        await field(page, "Bank account").selectOption(bank.id);
        await expect(field(page, "Bank account")).toHaveValue(bank.id);
      });

      await test.step("Payroll Preview calculates a row for the smoke employee", async () => {
        await visit(page, "/payroll", ["/api/payroll/options"]);
        await field(page, "Company").selectOption(company.id);
        await page.getByRole("textbox", { name: "Payroll month", exact: true }).fill(month);
        await page.getByRole("checkbox", { name: new RegExp(run) }).check();
        await field(page, "I have reviewed the current salary, insurance and advance details.").check();
        expect(await submit(page, "/api/payroll/preview", button(page, "Preview"))).toMatchObject({
          previewFingerprint: expect.any(String),
          rows: [expect.objectContaining({ employee: expect.objectContaining({ id: employee.id }) })],
        });
        await expect(page.getByRole("row").filter({ hasText: employee.empCode })).toBeVisible();
      });

      await test.step("Aging and Statement of Account reflect the invoice and partial payment", async () => {
        await visit(page, "/receivables-payables", ["/api/receivables-payables"]);
        await heading(page, "A/P Aging");
        await heading(page, "A/R Aging");
        const age = await get<{ ap: { total: string }; ar: { total: string } }>(page, `/api/aging?scope=slot${company.companySlot}&asOf=${day}`);
        expect(age).toMatchObject({ asOfDate: day, ap: { total: "57.50" }, ar: { total: "75.00" } });
        await button(page, "Statement of Account").click();
        await field(page, "Party").selectOption("customer");
        await field(page, "Party ID").fill(customer.id);
        await field(page, "Company ID").fill(company.id);
        await field(page, "From").fill(monthStart);
        await field(page, "To").fill(day);
        const statement = await submit(page, "/api/statement-of-account", button(page, "Generate"), "GET");
        expect(statement).toMatchObject({
          openingBalance: "0.00", closingBalance: "75.00",
          rows: expect.arrayContaining([
            expect.objectContaining({ reference: tag("Invoice") }),
            expect.objectContaining({ reference: tag("Payment") }),
          ]),
        });
        await expect(page.getByRole("cell", { name: tag("Payment"), exact: true })).toBeVisible();
      });

      await test.step("Financial Reports load for the smoke company", async () => {
        await visit(page, "/reports", ["/api/reports"]);
        await heading(page, "Financial Reports");
        await button(page, company.nameEn).click();
        await field(page, "From").fill(monthStart);
        await field(page, "To").fill(day);
        const report = await submit<{ rows: unknown[] }>(page, "/api/reports", button(page, "Run report"), "GET");
        expect(report).toMatchObject({
          scope: `slot${company.companySlot}`, companies: [expect.objectContaining({ id: company.id })],
        });
        expect(report.rows.length).toBeGreaterThan(0);
        await heading(page, "Executive Financial Summary");
      });

      await test.step("Fiscal Period Readiness counts the open sale without locking the period", async () => {
        await visit(page, "/accounting", ["/api/accounting"]);
        await page.getByRole("tab", { name: "Fiscal Periods", exact: true }).click();
        await heading(page, "Fiscal Periods");
        await field(page, "Company").selectOption(company.id);
        await field(page, "Period").fill(month);
        await field(page, "Start").fill(monthStart);
        await field(page, "End").fill(monthEnd);
        const period = await submit<RecordId>(page, "/api/fiscal-periods", button(page, "Create"));
        const readiness = await get(page, `/api/fiscal-periods/${period.id}/readiness`);
        expect(readiness).toMatchObject({ ready: false, openSales: 1, pendingApprovals: 0 });
        await expect(page.getByRole("row").filter({ hasText: company.nameEn })).toContainText("Open sales: 1");
      });
    });

    await test.step("6. Final browser health gate (HTML report captures failures)", async () => {
      cleanPage();
    });
  } catch (error) {
    cleanPage(true);
    throw error;
  }
});
