export const profileFields = [
  { key: "photo", en: "Profile photo", ar: "الصورة الشخصية" },
  { key: "position", en: "Work position / designation", ar: "المسمى الوظيفي" },
  { key: "department", en: "Department", ar: "القسم" },
  { key: "mobile", en: "Mobile number", ar: "رقم الجوال" },
  { key: "email", en: "Email ID", ar: "البريد الإلكتروني" },
  { key: "nationality", en: "Nationality", ar: "الجنسية" },
  { key: "contract", en: "Joining date & contract type", ar: "تاريخ الالتحاق ونوع العقد" },
] as const;
export const profileSections = [
  { key: "header", en: "Company letterhead & logo", ar: "ترويسة الشركة والشعار" },
  { key: "documents", en: "Documents & expiry dates", ar: "الوثائق وتواريخ الانتهاء" },
  { key: "address", en: "Home address", ar: "العنوان المنزلي" },
  { key: "salary", en: "Salary & allowances breakdown", ar: "تفاصيل الراتب" },
  { key: "bank", en: "Bank & payment details", ar: "البيانات البنكية وطريقة الدفع" },
  { key: "external", en: "External staff & care of details", ar: "بيانات الموظف الخارجي" },
  { key: "history", en: "Transfer history", ar: "سجل التنقلات" },
  { key: "images", en: "Attached document images", ar: "صور الوثائق المرفقة" },
  { key: "signatures", en: "Signatures", ar: "التوقيعات" },
] as const;
export type ProfileKey = typeof profileFields[number]["key"] | typeof profileSections[number]["key"];
export type ProfileSelection = Record<ProfileKey, boolean>;

export function profileSelection(mode: "default" | "all" | "basic", external: boolean): ProfileSelection {
  const keys = [...profileFields, ...profileSections];
  return Object.fromEntries(keys.map(({ key }) => [key,
    key === "external" && !external ? false : mode === "all" ? true :
      mode === "default" ? key !== "images" : profileFields.some((field) => field.key === key) || key === "header" || key === "signatures",
  ])) as ProfileSelection;
}
