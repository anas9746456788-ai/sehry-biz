import type { AdminDossierRecord, EmployeeDossierRecord, EmployeeRecord } from "@/lib/employees";
import type { JsonSafe } from "@/lib/serialize";

export type Employee = JsonSafe<EmployeeRecord>;
type DossierNames = { submitterName: string | null; approverName: string | null };
export type EmployeeDossier = JsonSafe<EmployeeDossierRecord> & DossierNames;
export type AdminDossier = JsonSafe<AdminDossierRecord> & DossierNames & { grossSalary: string };
export type SalaryValues = Pick<AdminDossier, "basicSalary" | "housingAllowance" | "transportAllowance" | "otherAllowances" | "gosiApplicable">;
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

export function employeeStatus(value: string, ar: boolean): string {
  const labels: Record<string, [string, string]> = {
    PENDING_ADMIN_APPROVAL: ["Pending admin approval", "بانتظار موافقة المسؤول"],
    APPROVED: ["Approved", "معتمد"], REJECTED: ["Rejected", "مرفوض"],
    ACTIVE: ["Active", "نشط"], INACTIVE: ["Inactive", "غير نشط"], TERMINATED: ["Terminated", "منتهية"],
    ON_LEAVE: ["On leave", "في إجازة"], SUSPENDED: ["Suspended", "موقوف"], RESIGNED: ["Resigned", "مستقيل"],
  };
  return labels[value]?.[ar ? 1 : 0] ?? value.replaceAll("_", " ");
}

export function employeeMessage(code: string, ar: boolean): string {
  const messages: Record<string, [string, string]> = {
    INVALID_INPUT: ["Please check the required fields.", "يرجى التحقق من الحقول المطلوبة."],
    ADDRESS_TOO_LONG: ["The combined passport address is too long. Shorten it and try again.", "عنوان جواز السفر طويل جدًا. اختصره وحاول مجددًا."],
    INVALID_REFERENCE: ["Please select valid shops and lookup values.", "يرجى اختيار فروع وقيم صالحة."],
    INVALID_IBAN: ["Enter a valid Saudi IBAN.", "أدخل رقم آيبان سعودي صالحًا."],
    INVALID_PHONE: ["Enter a 10-digit mobile number.", "أدخل رقم جوال من ١٠ أرقام."],
    INVALID_IQAMA: ["Iqama number must contain 10 digits.", "يجب أن يتكون رقم الإقامة من ١٠ أرقام."],
    INVALID_DIGITS: ["Check the postal code and emergency phone.", "تحقق من الرمز البريدي ورقم الطوارئ."],
    INVALID_DATE: ["Enter a valid date.", "أدخل تاريخًا صحيحًا."],
    DUPLICATE_EMPLOYEE: ["Employee code or national ID already exists.", "رمز الموظف أو رقم الهوية مستخدم بالفعل."],
    ACCESS_DENIED: ["You cannot access or edit this employee.", "لا يمكنك الوصول إلى هذا الموظف أو تعديله."],
    INVALID_IMAGE: ["The image is invalid or too large.", "الصورة غير صالحة أو كبيرة جدًا."],
    INVALID_IMAGE_TYPE: ["Choose a supported image.", "اختر صورة مدعومة."],
    FILE_TOO_LARGE: ["The image is too large.", "حجم الصورة كبير جدًا."],
    UPLOAD_FAILED: ["Employee saved, but a document upload failed. Retry the form.", "تم حفظ الموظف، لكن تحميل مستند فشل. أعد المحاولة."],
    CONCURRENT_UPDATE: ["Another update occurred. Reload and retry.", "حدث تحديث آخر. أعد التحميل وحاول مجددًا."],
    INVALID_APPROVAL_STATE: ["The employee's approval status changed. Reload and retry.", "تغيرت حالة موافقة الموظف. أعد التحميل وحاول مجددًا."],
    INVALID_SALARY: ["Enter non-negative amounts with at most two decimal places.", "أدخل مبالغ غير سالبة بمنزلتين عشريتين كحد أقصى."],
    SALARY_REQUIRED: ["Salary is required. Enter a valid Basic Salary greater than 0 before approving this employee.", "الراتب الأساسي مطلوب. يرجى إدخال راتب أساسي صحيح أكبر من صفر قبل اعتماد الموظف."],
    INVALID_REJECTION_REASON: ["Enter a rejection reason.", "أدخل سبب الرفض."],
    SERVER_ERROR: ["The request failed. Please try again.", "فشل الطلب. حاول مرة أخرى."],
  };
  return (messages[code] ?? messages.SERVER_ERROR)[ar ? 1 : 0];
}
