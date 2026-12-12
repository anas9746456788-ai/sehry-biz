import type { EmployeeRecord } from "@/lib/employees";
import type { JsonSafe } from "@/lib/serialize";

export type Employee = JsonSafe<EmployeeRecord>;
export type Option = { id: string; nameEn: string; nameAr: string; isActive?: boolean };
export type EmployeeOptions = {
  shops: (Option & { shopCode: string; company: { companySlot: number; nameEn: string; nameAr: string } })[];
  nationalities: Option[]; positions: Option[]; departments: Option[]; banks: Option[];
};
export const documentFields = [
  { field: "photoUrl", en: "Employee photo", ar: "صورة الموظف", width: 700, height: 900 },
  { field: "saudiIdImgUrl", en: "Saudi ID / Iqama", ar: "الهوية / الإقامة", width: 1011, height: 638 },
  { field: "baladiyaImgUrl", en: "Baladiya health card", ar: "البطاقة الصحية", width: 1011, height: 638 },
  { field: "passportImgUrl", en: "Passport bio page", ar: "صفحة بيانات الجواز", width: 1476, height: 1039 },
] as const;
export type DocumentField = typeof documentFields[number]["field"];

export function employeeMessage(code: string, ar: boolean): string {
  const messages: Record<string, [string, string]> = {
    INVALID_INPUT: ["Please check the required fields.", "يرجى التحقق من الحقول المطلوبة."],
    INVALID_REFERENCE: ["Please select valid shops and lookup values.", "يرجى اختيار فروع وقيم صالحة."],
    INVALID_IBAN: ["Enter a valid Saudi IBAN.", "أدخل رقم آيبان سعودي صالحًا."],
    INVALID_DATE: ["Enter a valid date.", "أدخل تاريخًا صحيحًا."],
    DUPLICATE_EMPLOYEE: ["Employee code or national ID already exists.", "رمز الموظف أو رقم الهوية مستخدم بالفعل."],
    ACCESS_DENIED: ["You cannot access or edit this employee.", "لا يمكنك الوصول إلى هذا الموظف أو تعديله."],
    INVALID_IMAGE: ["The image is invalid or too large to decode.", "الصورة غير صالحة أو كبيرة جدًا."],
    INVALID_IMAGE_TYPE: ["Use a PNG, JPEG, or WebP image.", "استخدم صورة PNG أو JPEG أو WebP."],
    FILE_TOO_LARGE: ["The image must be no larger than 5 MB.", "يجب ألا يتجاوز حجم الصورة 5 ميجابايت."],
    UPLOAD_FAILED: ["Employee saved, but a document upload failed. Retry the form.", "تم حفظ الموظف، لكن تحميل مستند فشل. أعد المحاولة."],
    CONCURRENT_UPDATE: ["Another update occurred. Reload and retry.", "حدث تحديث آخر. أعد التحميل وحاول مجددًا."],
    SERVER_ERROR: ["The request failed. Please try again.", "فشل الطلب. حاول مرة أخرى."],
  };
  return (messages[code] ?? messages.SERVER_ERROR)[ar ? 1 : 0];
}
