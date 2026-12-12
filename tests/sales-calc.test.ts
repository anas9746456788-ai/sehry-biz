import assert from "node:assert/strict";
import test from "node:test";
import { calculateSales, type SalesAmounts } from "../lib/sales-calc";

const amounts: SalesAmounts = {
  cash: "115.00",
  cards: {
    MADA: { amount: "100.00", ratePct: "2.000", vatPct: "15.00" },
    VISA: { amount: "50.00", ratePct: "1.500", vatPct: "15.00" },
    MASTERCARD: { amount: "0", ratePct: "0", vatPct: "15" },
    AMEX: { amount: "0", ratePct: "0", vatPct: "15" },
    OTHER: { amount: "0", ratePct: "0", vatPct: "15" },
  },
};

test("sales VAT, rounded card fees and settlement use exact decimal arithmetic", () => {
  const result = calculateSales(amounts);
  assert.equal(result.totalGross, "265.00");
  assert.equal(result.outputVat, "34.57");
  assert.equal(result.netSales, "230.43");
  assert.equal(result.totalMdrFee, "2.75");
  assert.equal(result.mdrInputVat, "0.41");
  assert.equal(result.totalMdrDeduction, "3.16");
  assert.equal(result.netSettlement, "146.84");
  assert.equal(result.cards[1].vat, "0.11");
});

test("rates and amounts reject invalid values rather than silently defaulting", () => {
  assert.throws(() => calculateSales({ ...amounts, cash: "-1" }), /INVALID_SALES_AMOUNT/);
  assert.throws(() => calculateSales({ ...amounts, cash: "0.001" }), /INVALID_SALES_AMOUNT/);
  assert.throws(() => calculateSales({ ...amounts, cards: { ...amounts.cards,
    MADA: { ...amounts.cards.MADA, ratePct: "100.001" } } }), /INVALID_SALES_RATE/);
});
