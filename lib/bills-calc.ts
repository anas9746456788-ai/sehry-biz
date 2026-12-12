export function calculateBill(amount: string, basis: "NET" | "GROSS", taxable: boolean) {
  if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(amount)) throw new Error("INVALID_BILL_AMOUNT");
  const [whole, fraction = ""] = amount.split(".");
  const hundred = BigInt(100);
  const value = BigInt(whole) * hundred + BigInt(fraction.padEnd(2, "0"));
  const denominator = basis === "NET" ? hundred : BigInt(115);
  const tax = taxable ? (value * BigInt(15) + denominator / BigInt(2)) / denominator : BigInt(0);
  const net = basis === "NET" ? value : value - tax;
  const gross = basis === "NET" ? value + tax : value;
  if (gross > BigInt("999999999999999")) throw new Error("INVALID_BILL_AMOUNT");
  const format = (cents: bigint) => `${cents / hundred}.${String(cents % hundred).padStart(2, "0")}`;
  return { net: format(net), tax: format(tax), gross: format(gross) };
}
