import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { billStatus, validateAllocation, validateCreditLimit } from "../lib/ap-ar";
import { assertBalancedJournal, creditInvoiceJournalLines, incomingArPaymentJournalLines, outgoingApPaymentJournalLines } from "../lib/gl-calculation";

class Rollback extends Error {}

test("Upgrade 4 PostgreSQL rollback-isolated A/P and A/R checks", { skip: !process.env.AP_AR_DB_TEST }, async () => {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  await assert.rejects(prisma.$transaction(async (tx) => {
    const company = await tx.company.findFirstOrThrow({ orderBy: { companySlot: "asc" } });
    const category = await tx.shopCategory.findFirstOrThrow();
    const adminRole = await tx.role.findUniqueOrThrow({ where: { roleCode: "FULL_ACCESS_ADMIN" } });
    const user = await tx.user.create({ data: { username: `apar-db-${suffix}`, fullName: "A/P A/R DB", passwordHash: "x", roleId: adminRole.id } });
    const shop = await tx.shop.create({ data: { shopCode: `AR${suffix}`, companyId: company.id, categoryId: category.id, nameEn: "A/P A/R test", nameAr: "اختبار", settlementType: "OWN_STORE" } });
    const supplier = await tx.supplier.create({ data: { nameEn: `Supplier ${suffix}`, vatTrn: `8${suffix.padEnd(14, "0").slice(0,14)}` } });
    const bill = await tx.purchaseBill.create({ data: { companyId: company.id, shopId: shop.id, supplierId: supplier.id, billNumber: `AP-${suffix}`, billDate: new Date("2026-12-01T00:00:00Z"), dueDate: new Date("2026-12-31T00:00:00Z"), amountExclTax: "100", taxAmount: "15", totalAmount: "115", paymentMethod: "CREDIT", paidAmount: "0", balanceDue: "115", paymentStatus: "UNPAID", createdBy: user.id } });
    validateAllocation(bill.totalAmount, bill.paidAmount, new Prisma.Decimal(40));
    await tx.purchaseBill.update({ where: { id: bill.id }, data: { paidAmount: "40", balanceDue: "75", paymentStatus: "PARTIAL" } });
    await tx.purchaseBill.update({ where: { id: bill.id }, data: { paidAmount: "115", balanceDue: "0", paymentStatus: "PAID" } });
    await tx.$executeRaw`SAVEPOINT ap_overpayment`;
    await assert.rejects(tx.purchaseBill.update({ where: { id: bill.id }, data: { paidAmount: "116" } }));
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT ap_overpayment`;

    const customer = await tx.creditCustomer.create({ data: { companyId: company.id, code: `AR${suffix}`, nameEn: `Customer ${suffix}`, creditLimit: "200", openingBalance: "0" } });
    const invoice = await tx.creditInvoice.create({ data: { companyId: company.id, shopId: shop.id, creditCustomerId: customer.id, invoiceNo: `AR-${suffix}`, invoiceDate: new Date("2026-12-01T00:00:00Z"), dueDate: new Date("2026-12-31T00:00:00Z"), subtotal: "100", vatAmount: "15", totalAmount: "115", status: "POSTED", createdById: user.id } });
    assert.equal(validateCreditLimit(customer.openingBalance, invoice.totalAmount, customer.creditLimit), true);
    await tx.creditInvoice.update({ where: { id: invoice.id }, data: { paidAmount: "40", status: "PARTIAL" } });
    await tx.creditInvoice.update({ where: { id: invoice.id }, data: { paidAmount: "115", status: "PAID" } });
    await tx.$executeRaw`SAVEPOINT ar_overpayment`;
    await assert.rejects(tx.creditInvoice.update({ where: { id: invoice.id }, data: { paidAmount: "116" } }));
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT ar_overpayment`;

    assert.doesNotThrow(() => assertBalancedJournal(creditInvoiceJournalLines({ shopId: shop.id, subtotal: new Prisma.Decimal(100), vatAmount: new Prisma.Decimal(15), totalAmount: new Prisma.Decimal(115) })));
    assert.doesNotThrow(() => assertBalancedJournal(outgoingApPaymentJournalLines({ shopId: shop.id, amount: new Prisma.Decimal(115), paymentMethod: "BANK_TRANSFER" })));
    assert.doesNotThrow(() => assertBalancedJournal(incomingArPaymentJournalLines({ shopId: shop.id, amount: new Prisma.Decimal(115), paymentMethod: "CASH" })));
    assert.equal(billStatus(new Prisma.Decimal(115), bill.totalAmount), "PAID");
    throw new Rollback();
  }, { timeout: 60000 }), Rollback);
});
