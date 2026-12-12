export const addressFields = [
  { key: "house", en: "House Name / Flat / Building", ar: "اسم المنزل / رقم المبنى" },
  { key: "street", en: "Street / Area / Locality", ar: "الشارع / المنطقة" },
  { key: "city", en: "Village / Post Office / City", ar: "القرية / المدينة / البريد" },
  { key: "district", en: "District / Governorate", ar: "المحافظة / المديرية" },
  { key: "state", en: "State / Province", ar: "الولاية / الإقليم" },
  { key: "country", en: "Home Country", ar: "البلد الأم" },
  { key: "emergencyName", en: "Home Emergency Contact Name", ar: "اسم جهة الطوارئ في الوطن" },
  { key: "emergencyPhone", en: "Home Emergency Contact Phone", ar: "رقم الطوارئ في الوطن" },
] as const;

export type AddressKey = typeof addressFields[number]["key"];
export type PassportAddress = Record<AddressKey | "legacy", string>;
const prefix = "SHEHRY_PASSPORT_ADDRESS_V1:";

export function emptyPassportAddress(): PassportAddress {
  return { house: "", street: "", city: "", district: "", state: "", country: "", emergencyName: "", emergencyPhone: "", legacy: "" };
}

export function parsePassportAddress(value: string | null | undefined): PassportAddress {
  const empty = emptyPassportAddress();
  if (!value) return empty;
  if (value.startsWith(prefix)) {
    try {
      const parsed: unknown = JSON.parse(value.slice(prefix.length));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if (Object.keys(empty).every((key) => record[key] === undefined || typeof record[key] === "string")) {
          for (const key of Object.keys(empty) as (keyof PassportAddress)[]) {
            if (typeof record[key] === "string") empty[key] = record[key];
          }
          return empty;
        }
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return { ...empty, legacy: value };
}

export function serializePassportAddress(address: PassportAddress): string {
  if (!addressFields.some(({ key }) => address[key].trim())) return address.legacy;
  return prefix + JSON.stringify(address);
}

export function formatPassportAddress(address: PassportAddress, zip: string | null | undefined): string {
  return [address.legacy, ...addressFields.map(({ key }) => address[key]), zip ?? ""].filter((value) => value.trim()).join("\n");
}