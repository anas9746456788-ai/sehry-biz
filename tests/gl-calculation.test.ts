import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import {
  assertBalancedJournal,
  billJournalLines,
  expenseJournalLines,
  payrollJournalLines,
  saleJournalLines,
} from "../lib/gl-calculation";

const decimal = (value: string) => new Prisma.Decimal(value);
const assertTotal = (lines: ReturnType<typeof saleJournalLines>, expected: string) => {
  const totals = assertBalancedJournal(lines);
  assert.equal(totals.debit.toFixed(2), expected);
  assert.equal(totals.credit.toFixed(2), expected);
};

test("daily sales post cash, card settlement, MDR, input VAT, revenue and output VAT", () => {
  const lines = saleJournalLines({
    shopId: BigInt(1), cashAmt: decimal("115"), totalGross: decimal("265"),
    outputVat: decimal("34.57"), totalMdrFee: decimal("2.75"), mdrInputVat: decimal("0.41"), netSettlement: decimal("146.84"),
  });
  assertTotal(lines, "265.00");
  assert.deepEqual(lines.map((item) => item.accountCode), ["1010", "1020", "5020", "1030", "4010", "2020"]);
});

test("purchase bills balance to cash, bank or supplier payable", () => {
  for (const [paymentMethod, creditAccount] of [
    ["CASH", "1010"], ["CARD", "1020"], ["TRANSFER", "1020"], ["CREDIT", "2010"],
  ] as const) {
    const lines = billJournalLines({
      shopId: BigInt(2), amountExclTax: decimal("100"), taxAmount: decimal("15"),
      totalAmount: decimal("115"), paymentMethod,
    });
    assertTotal(lines, "115.00");
    assert.equal(lines[2].accountCode, creditAccount);
  }
});

test("expenses use the category account and payment account with recoverable VAT", () => {
  const lines = expenseJournalLines({
    shopId: null, amountExclVat: decimal("50.25"), vatAmount: decimal("7.54"),
    totalAmount: decimal("57.79"), paymentMethod: "TRANSFER", categoryAccountCode: "6020",
  });
  assertTotal(lines, "57.79");
  assert.equal(lines[0].accountCode, "6020");
  assert.equal(lines[2].accountCode, "1020");
});

test("approved payroll balances salaries, statutory liabilities and advance recovery", () => {
  const lines = payrollJournalLines([{
    shopId: BigInt(3), grossSalary: decimal("8000"), gosiDeduction: decimal("800"),
    unpaidLeaveDeduction: decimal("200"), advanceDeduction: decimal("500"),
    statutoryDeductionArt91: decimal("100"), otherDeductions: decimal("50"), netSalary: decimal("6350"),
  }]);
  assertTotal(lines, "8000.00");
  assert.equal(lines.find((item) => item.accountCode === "1040")?.credit.toFixed(2), "500.00");
  assert.equal(lines.find((item) => item.accountCode === "2030")?.credit.toFixed(2), "6350.00");
});

test("zero-value journal rows are ignored but an unbalanced or empty journal is rejected", () => {
  const valid = [
    { accountCode: "1010", debit: decimal("1"), credit: decimal("0"), narration: "Debit" },
    { accountCode: "4010", debit: decimal("0"), credit: decimal("1"), narration: "Credit" },
    { accountCode: "1030", debit: decimal("0"), credit: decimal("0"), narration: "Not used" },
  ];
  assertTotal(valid, "1.00");
  assert.throws(() => assertBalancedJournal([]), /EMPTY_JOURNAL/);
  assert.throws(() => assertBalancedJournal([{ ...valid[0], credit: decimal("0.50") }]), /INVALID_JOURNAL/);
  assert.throws(() => assertBalancedJournal([valid[0]]), /UNBALANCED_JOURNAL/);
});
