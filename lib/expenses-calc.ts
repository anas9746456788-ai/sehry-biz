import { calculateBill } from "@/lib/bills-calc";

export function calculateExpense(amount: string, basis: "NET" | "GROSS", taxable: boolean) {
  return calculateBill(amount, basis, taxable);
}
