import assert from "node:assert/strict";
import test from "node:test";
import { calculatePayroll } from "../lib/payroll-calculation";

const input = {
  basicSalary: "6000.00", housingAllowance: "2000.00", transportAllowance: "0", otherAllowances: "0",
  overtimeHours: "10", actualHourlyWage: "33.33", basicHourlyWage: "25.00", dailyWage: "266.67",
  gosiContributionBase: "8000.00", gosiRatePercent: "10", unpaidLeaveDeduction: "0", advanceDeduction: "200.00",
  statutoryDeductionArt91: "100.00", otherDeductions: "0",
};

test("payroll calculates overtime from actual and basic hourly wages and uses exact decimal arithmetic", () => {
  const result = calculatePayroll(input);
  assert.equal(result.overtimePay.toFixed(2), "458.30");
  assert.equal(result.grossSalary.toFixed(2), "8458.30");
  assert.equal(result.totalDeductions.toFixed(2), "1100.00");
  assert.equal(result.netSalary.toFixed(2), "7358.30");
  assert.equal(calculatePayroll({ ...input, actualHourlyWage: "33.333333" }).overtimePay.toFixed(2), "458.33");
  assert.equal(calculatePayroll({ ...input, gosiContributionBase: "1234.56", gosiRatePercent: "9.75" }).gosiDeduction.toFixed(2), "120.37");
});

test("payroll rejects deductions beyond the ordinary statutory limits", () => {
  assert.throws(() => calculatePayroll({ ...input, statutoryDeductionArt91: "1333.36" }), /DAMAGE_DEDUCTION_LIMIT/);
  assert.throws(() => calculatePayroll({ ...input, advanceDeduction: "845.84" }), /ADVANCE_DEDUCTION_LIMIT/);
  assert.throws(() => calculatePayroll({ ...input, gosiRatePercent: "52.5" }), /TOTAL_DEDUCTION_LIMIT/);
});

test("payroll requires valid and explicit amounts and overtime wage inputs", () => {
  assert.throws(() => calculatePayroll({ ...input, gosiContributionBase: "" }), /INVALID_AMOUNT/);
  assert.throws(() => calculatePayroll({ ...input, gosiRatePercent: "100.0001" }), /INVALID_GOSI_RATE/);
  assert.throws(() => calculatePayroll({ ...input, actualHourlyWage: "0" }), /INVALID_OVERTIME/);
  assert.throws(() => calculatePayroll({ ...input, overtimeHours: "-1" }), /INVALID_OVERTIME/);
  assert.throws(() => calculatePayroll({ ...input, dailyWage: "1.1234567" }), /INVALID_WAGE_RATE/);
  assert.throws(() => calculatePayroll({ ...input, basicSalary: "9999999999999.99" }), /AMOUNT_TOO_LARGE/);
});
