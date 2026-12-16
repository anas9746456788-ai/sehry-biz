import type { CompanyRecord } from "@/lib/companies";
import type { JsonSafe } from "@/lib/serialize";

export type Company = JsonSafe<CompanyRecord>;
export type CompanyForm = {
  companySlot: 1 | 2;
  companyCode: string;
  nameEn: string;
  nameAr: string;
  vatTrn: string;
  crNumber: string;
  mhrsdFileNo: string;
  gosiRegNo: string;
  nationalAddressEn: string;
  nationalAddressAr: string;
  status: "ACTIVE" | "INACTIVE";
};

export const inputClass = "mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground outline-brand-gold";
export const buttonClass = "rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium hover:border-brand-gold";
export const primaryButtonClass = "rounded-lg border border-brand-gold bg-brand-gold px-3 py-2 text-sm font-semibold text-brand-navy hover:bg-brand-gold-highlight";

export function companyForm(slot: 1 | 2, company?: Company): CompanyForm {
  return {
    companySlot: slot, companyCode: company?.companyCode ?? "",
    nameEn: company?.nameEn ?? "", nameAr: company?.nameAr ?? "",
    vatTrn: company?.vatTrn ?? "", crNumber: company?.crNumber ?? "",
    mhrsdFileNo: company?.mhrsdFileNo ?? "", gosiRegNo: company?.gosiRegNo ?? "",
    nationalAddressEn: company?.nationalAddressEn ?? "", nationalAddressAr: company?.nationalAddressAr ?? "",
    status: company?.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
  };
}

export const companyFields = [
  { key: "companyCode", en: "Company code", ar: "رمز الشركة", max: 20, required: true },
  { key: "nameEn", en: "English name", ar: "الاسم بالإنجليزية", max: 200, required: true },
  { key: "nameAr", en: "Arabic name", ar: "الاسم بالعربية", max: 200, required: true },
  { key: "vatTrn", en: "VAT TRN (15 digits)", ar: "الرقم الضريبي (15 رقمًا)", max: 15, required: true },
  { key: "crNumber", en: "CR number", ar: "رقم السجل التجاري", max: 30, required: true },
  { key: "mhrsdFileNo", en: "MHRSD file number", ar: "رقم ملف وزارة الموارد البشرية", max: 50, required: false },
  { key: "gosiRegNo", en: "GOSI registration number", ar: "رقم تسجيل التأمينات", max: 50, required: false },
  { key: "nationalAddressEn", en: "National address (English)", ar: "العنوان الوطني بالإنجليزية", max: 1000, required: false },
  { key: "nationalAddressAr", en: "National address (Arabic)", ar: "العنوان الوطني بالعربية", max: 1000, required: false },
] as const;

export function companyRows(company: Company, ar: boolean): { label: string; value: string }[] {
  return [
    { label: ar ? "الشركة" : "Company", value: ar ? company.nameAr : company.nameEn },
    ...companyFields.map((field) => ({
      label: ar ? field.ar : field.en,
      value: company[field.key] || "—",
    })),
    { label: ar ? "الحالة" : "Status", value: company.status === "ACTIVE"
      ? (ar ? "نشطة" : "Active") : (ar ? "غير نشطة" : "Inactive") },
  ];
}

export async function exportCompanies(companies: Company[], ar: boolean): Promise<void> {
  const { exportToXlsx } = await import("@/lib/exports");
  await exportToXlsx({
    fileName: companies.length === 1 ? `company-${companies[0].companySlot}` : "companies",
    sheetName: "Companies",
    columns: [
      { key: "slot", header: ar ? "الشركة" : "Company", width: 25 },
      ...companyFields.map((field) => ({ key: field.key, header: ar ? field.ar : field.en, width: 25 })),
      { key: "status", header: ar ? "الحالة" : "Status", width: 15 },
    ],
    rows: companies.map((company) => ({
      slot: ar ? company.nameAr : company.nameEn, companyCode: company.companyCode,
      nameEn: company.nameEn, nameAr: company.nameAr, vatTrn: company.vatTrn,
      crNumber: company.crNumber, mhrsdFileNo: company.mhrsdFileNo,
      gosiRegNo: company.gosiRegNo, nationalAddressEn: company.nationalAddressEn,
      nationalAddressAr: company.nationalAddressAr, status: company.status,
    })),
  });
}

export async function responseError(response: Response): Promise<string> {
  const body: { error?: string } = await response.json();
  return body.error ?? "SERVER_ERROR";
}

export function companyErrorMessage(code: string, ar: boolean): string {
  const messages: Record<string, [string, string]> = {
    INVALID_SLOT: ["The company slot must be 1 or 2 and cannot be changed.", "يجب أن يكون رقم الشركة 1 أو 2 ولا يمكن تغييره."],
    INVALID_VAT: ["VAT TRN must contain exactly 15 digits.", "يجب أن يتكون الرقم الضريبي من 15 رقمًا بالضبط."],
    INVALID_INPUT: ["Please check the required fields.", "يرجى التحقق من الحقول المطلوبة."],
    DUPLICATE_COMPANY: ["Company code, VAT TRN, CR number, or slot already exists.", "رمز الشركة أو الرقم الضريبي أو رقم السجل أو رقم الشركة مستخدم بالفعل."],
    DUPLICATE_SLOT: ["This slot is already configured.", "تم إعداد هذا الرقم بالفعل."],
    COMPANY_LIMIT: ["Only two companies are allowed.", "يسمح بشركتين فقط."],
    INVALID_COMPANY_CONFIGURATION: ["The stored company slots are invalid. An administrator must correct the existing data.", "أرقام الشركات المخزنة غير صالحة. يجب على المسؤول تصحيح البيانات الحالية."],
    FILE_TOO_LARGE: ["The logo is empty or too large.", "الشعار فارغ أو حجمه كبير جدًا."],
    INVALID_IMAGE_TYPE: ["Choose a supported image.", "اختر صورة مدعومة."],
    INVALID_IMAGE: ["The image is invalid or too large.", "الصورة غير صالحة أو كبيرة جدًا."],
    CONCURRENT_UPDATE: ["Another update occurred. Reload and try again.", "حدث تحديث آخر. أعد التحميل وحاول مجددًا."],
    NOT_FOUND: ["Company not found.", "الشركة غير موجودة."],
    LOGO_UPLOAD_FAILED: ["Company saved, but the logo upload failed. Try saving again.", "تم حفظ الشركة، لكن تحميل الشعار فشل. حاول الحفظ مرة أخرى."],
    SERVER_ERROR: ["The request failed. Please try again.", "فشل الطلب. حاول مرة أخرى."],
  };
  if (code.startsWith("LOGO_UPLOAD_FAILED:")) {
    const reason = code.slice("LOGO_UPLOAD_FAILED:".length);
    return `${messages.LOGO_UPLOAD_FAILED[ar ? 1 : 0]} ${(messages[reason] ?? messages.SERVER_ERROR)[ar ? 1 : 0]}`;
  }
  return (messages[code] ?? messages.SERVER_ERROR)[ar ? 1 : 0];
}
