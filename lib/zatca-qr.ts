export type ZatcaInvoice = {
  sellerName: string;
  vatNumber: string;
  timestamp: string;
  total: string;
  vat: string;
};

export function decodeZatcaQr(payload: string): ZatcaInvoice {
  const raw = payload.trim();
  if (!raw || raw.length > 4096 || raw.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(raw)) {
    throw new Error("INVALID_QR");
  }
  const bytes = Uint8Array.from(atob(raw), (char) => char.charCodeAt(0));
  const fields = new Map<number, string>();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (let i = 0; i < bytes.length;) {
      if (i + 2 > bytes.length) throw new Error("INVALID_QR");
      const tag = bytes[i++], length = bytes[i++];
      if (i + length > bytes.length || fields.has(tag)) throw new Error("INVALID_QR");
      fields.set(tag, decoder.decode(bytes.subarray(i, i + length)));
      i += length;
    }
  } catch {
    throw new Error("INVALID_QR");
  }
  const sellerName = fields.get(1), vatNumber = fields.get(2), timestamp = fields.get(3), total = fields.get(4), vat = fields.get(5);
  if (!sellerName?.trim() || !vatNumber || !/^\d{15}$/.test(vatNumber) || !timestamp ||
      !/^\d{4}-\d{2}-\d{2}T/.test(timestamp) || Number.isNaN(Date.parse(timestamp)) ||
      !total || !vat || !/^\d{1,13}(?:\.\d{1,2})?$/.test(total) || !/^\d{1,13}(?:\.\d{1,2})?$/.test(vat)) {
    throw new Error("INVALID_QR");
  }
  const date = new Date(`${timestamp.slice(0, 10)}T00:00:00.000Z`);
  const cents = (value: string) => {
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
  };
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== timestamp.slice(0, 10) || cents(vat) > cents(total)) throw new Error("INVALID_QR");
  return { sellerName, vatNumber, timestamp, total, vat };
}
