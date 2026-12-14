import { Prisma, type SalesChannelType, type SettlementPaymentDestination } from "@prisma/client";

export type JournalLineDraft = {
  accountCode: string;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
  shopId?: bigint | null;
  narration: string;
};

type SalePosting = {
  shopId: bigint;
  cashAmt: Prisma.Decimal;
  totalGross: Prisma.Decimal;
  outputVat: Prisma.Decimal;
  totalMdrFee: Prisma.Decimal;
  mdrInputVat: Prisma.Decimal;
  netSettlement: Prisma.Decimal;
  cashVariance?: Prisma.Decimal | null;
  channelBreakdowns?: { netReceivable: Prisma.Decimal; commissionAmount: Prisma.Decimal; salesChannel: { channelType: SalesChannelType } }[];
};

type BillPosting = {
  shopId: bigint;
  amountExclTax: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  paymentMethod: string;
};

type ExpensePosting = {
  shopId: bigint | null;
  amountExclVat: Prisma.Decimal;
  vatAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  paymentMethod: string;
  categoryAccountCode: string;
};

type PayrollSlipPosting = {
  shopId: bigint;
  grossSalary: Prisma.Decimal;
  gosiDeduction: Prisma.Decimal;
  unpaidLeaveDeduction: Prisma.Decimal;
  advanceDeduction: Prisma.Decimal;
  statutoryDeductionArt91: Prisma.Decimal;
  otherDeductions: Prisma.Decimal;
  netSalary: Prisma.Decimal;
  gosiEmployeeShare?: Prisma.Decimal;
  gosiEmployerShare?: Prisma.Decimal;
};

export function creditInvoiceJournalLines(input: {
  shopId: bigint;
  subtotal: Prisma.Decimal;
  vatAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
}): JournalLineDraft[] {
  return [
    line("1070", input.totalAmount, 0, "Corporate credit invoice receivable", input.shopId),
    line("4010", 0, input.subtotal, "Corporate credit sales revenue", input.shopId),
    line("2020", 0, input.vatAmount, "Corporate credit output VAT", input.shopId),
  ];
}

export function incomingArPaymentJournalLines(input: {
  shopId: bigint | null;
  amount: Prisma.Decimal;
  paymentMethod: string;
}): JournalLineDraft[] {
  return [
    line(input.paymentMethod === "CASH" ? "1010" : "1020", input.amount, 0, "A/R payment received", input.shopId),
    line("1070", 0, input.amount, "Credit customer collection", input.shopId),
  ];
}

export function outgoingApPaymentJournalLines(input: {
  shopId: bigint | null;
  amount: Prisma.Decimal;
  paymentMethod: string;
}): JournalLineDraft[] {
  return [
    line("2010", input.amount, 0, "Supplier payable settlement", input.shopId),
    line(input.paymentMethod === "CASH" ? "1010" : "1020", 0, input.amount, "A/P payment made", input.shopId),
  ];
}

function line(
  accountCode: string,
  debit: Prisma.Decimal.Value,
  credit: Prisma.Decimal.Value,
  narration: string,
  shopId?: bigint | null,
): JournalLineDraft {
  return { accountCode, debit: new Prisma.Decimal(debit), credit: new Prisma.Decimal(credit), narration, shopId };
}

function money(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function saleJournalLines(sale: SalePosting): JournalLineDraft[] {
  const netRevenue = money(sale.totalGross.minus(sale.outputVat));
  const variance = sale.cashVariance ?? new Prisma.Decimal(0);
  return [
    // Cash in hand reflects the counted drawer (cash + variance); the difference goes to Cash Short & Over.
    line("1010", sale.cashAmt.plus(variance), 0, "Cash receipts", sale.shopId),
    ...(variance.isZero() ? [] : [line("6070", variance.lt(0) ? variance.negated() : 0, variance.gt(0) ? variance : 0, variance.lt(0) ? "Cash shortage" : "Cash overage", sale.shopId)]),
    line("1020", sale.netSettlement, 0, "Card settlement receivable", sale.shopId),
    line("5020", sale.totalMdrFee, 0, "Card processing charges", sale.shopId),
    line("1030", sale.mdrInputVat, 0, "Card processing input VAT", sale.shopId),
    ...(sale.channelBreakdowns ?? []).flatMap((item) => [
      line(channelReceivableAccount(item.salesChannel.channelType), item.netReceivable, 0, "Channel receivable", sale.shopId),
      line("5030", item.commissionAmount, 0, "Delivery commission expense", sale.shopId),
    ]),
    line("4010", 0, netRevenue, "POS sales revenue", sale.shopId),
    line("2020", 0, sale.outputVat, "POS output VAT", sale.shopId),
  ];
}

export function channelReceivableAccount(type: SalesChannelType) {
  return type === "OWN_COD" ? "1050" : type === "DELIVERY_APP" ? "1060" : "1070";
}

export function settlementJournalLines(input: {
  shopId: bigint; channelType: SalesChannelType; paymentDestination: SettlementPaymentDestination;
  grossSettledAmount: Prisma.Decimal; feeAdjustment: Prisma.Decimal; netReceivedAmount: Prisma.Decimal;
}): JournalLineDraft[] {
  return [
    line(input.paymentDestination === "CASH_HAND" ? "1010" : "1020", input.netReceivedAmount, 0, "Channel collection", input.shopId),
    line("6060", input.feeAdjustment, 0, "Settlement fee adjustment", input.shopId),
    line(channelReceivableAccount(input.channelType), 0, input.grossSettledAmount, "Channel receivable collection", input.shopId),
  ];
}

export function depositJournalLines(input: { shopId: bigint; amount: Prisma.Decimal }): JournalLineDraft[] {
  return [
    line("1020", input.amount, 0, "Bank cash deposit", input.shopId),
    line("1010", 0, input.amount, "Cash moved to bank", input.shopId),
  ];
}

export function billJournalLines(bill: BillPosting): JournalLineDraft[] {
  const creditAccount = bill.paymentMethod === "CREDIT" ? "2010" : bill.paymentMethod === "CASH" ? "1010" : "1020";
  return [
    line("5010", bill.amountExclTax, 0, "Purchases and cost of goods", bill.shopId),
    line("1030", bill.taxAmount, 0, "Purchase input VAT", bill.shopId),
    line(creditAccount, 0, bill.totalAmount, bill.paymentMethod === "CREDIT" ? "Supplier payable" : "Purchase payment", bill.shopId),
  ];
}

export function expenseJournalLines(expense: ExpensePosting): JournalLineDraft[] {
  const creditAccount = expense.paymentMethod === "CASH" ? "1010" : "1020";
  return [
    line(expense.categoryAccountCode, expense.amountExclVat, 0, "Expense", expense.shopId),
    line("1030", expense.vatAmount, 0, "Expense input VAT", expense.shopId),
    line(creditAccount, 0, expense.totalAmount, "Expense payment", expense.shopId),
  ];
}

export function payrollJournalLines(slips: PayrollSlipPosting[]): JournalLineDraft[] {
  const grossSalary = slips.reduce((sum, slip) => sum.plus(slip.grossSalary), new Prisma.Decimal(0));
  const employeeGosi = slips.reduce((sum, slip) => sum.plus(slip.gosiEmployeeShare ?? slip.gosiDeduction), new Prisma.Decimal(0));
  const employerGosi = slips.reduce((sum, slip) => sum.plus(slip.gosiEmployerShare ?? 0), new Prisma.Decimal(0));
  const netSalary = slips.reduce((sum, slip) => sum.plus(slip.netSalary), new Prisma.Decimal(0));
  const advanceDeductions = slips.reduce((sum, slip) => sum.plus(slip.advanceDeduction), new Prisma.Decimal(0));
  const deductionCredits = slips.reduce((sum, slip) => sum.plus(slip.unpaidLeaveDeduction).plus(slip.statutoryDeductionArt91).plus(slip.otherDeductions), new Prisma.Decimal(0));
  return [
    line("6010", grossSalary, 0, "Salaries and allowances expense"),
    line("6081", employerGosi, 0, "GOSI employer contribution expense"),
    line("2030", 0, netSalary, "Net salaries payable"),
    line("2040", 0, employeeGosi.plus(employerGosi), "GOSI payable"),
    ...(advanceDeductions.isZero() ? [] : [line("1040", 0, advanceDeductions, "Salary advance recovery")]),
    ...(deductionCredits.isZero() ? [] : [line("6010", 0, deductionCredits, "Other payroll deductions")]),
  ].filter((entry) => !entry.debit.isZero() || !entry.credit.isZero());
}

export function assertBalancedJournal(lines: JournalLineDraft[]): { debit: Prisma.Decimal; credit: Prisma.Decimal } {
  if (!lines.length) throw new Error("EMPTY_JOURNAL");
  let debit = new Prisma.Decimal(0);
  let credit = new Prisma.Decimal(0);
  for (const entry of lines) {
    const rowDebit = entry.debit.toDecimalPlaces(2);
    const rowCredit = entry.credit.toDecimalPlaces(2);
    if (rowDebit.isNegative() || rowCredit.isNegative() || (!rowDebit.isZero() && !rowCredit.isZero()) ||
      !rowDebit.equals(entry.debit) || !rowCredit.equals(entry.credit) ||
      rowDebit.abs().gt("9999999999999.99") || rowCredit.abs().gt("9999999999999.99") ||
      !entry.accountCode) {
      throw new Error("INVALID_JOURNAL");
    }
    if (rowDebit.isZero() && rowCredit.isZero()) continue;
    debit = debit.plus(rowDebit);
    credit = credit.plus(rowCredit);
  }
  if (debit.isZero()) throw new Error("EMPTY_JOURNAL");
  if (!debit.equals(credit)) throw new Error("UNBALANCED_JOURNAL");
  return { debit, credit };
}
