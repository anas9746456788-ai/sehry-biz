import type { ShopRecord } from "@/lib/shops";
import type { JsonSafe } from "@/lib/serialize";
import { settlementLabel } from "@/lib/shop-shared";
import { exportToXlsx } from "@/lib/exports";

export type Shop = JsonSafe<ShopRecord>;
export type ShopForm = {
  companyId: string; categoryId: string; nameEn: string; nameAr: string;
  settlementType: string; googleMapUrl: string; latitude: string; longitude: string; status: string;
};
export type Category = { id: string; nameEn: string; nameAr: string; isActive: boolean };

export function shopForm(shop?: Shop): ShopForm {
  return {
    companyId: shop?.companyId ?? "", categoryId: shop?.categoryId ?? "",
    nameEn: shop?.nameEn ?? "", nameAr: shop?.nameAr ?? "",
    settlementType: shop?.settlementType ?? "OWN_STORE", googleMapUrl: shop?.googleMapUrl ?? "",
    latitude: shop?.latitude ?? "", longitude: shop?.longitude ?? "", status: shop?.status ?? "ACTIVE",
  };
}

export function shopRows(shop: Shop, ar: boolean): { label: string; value: string }[] {
  const t = (en: string, arabic: string) => ar ? arabic : en;
  return [
    { label: t("Shop code", "رمز الفرع"), value: shop.shopCode },
    { label: t("English name", "الاسم بالإنجليزية"), value: shop.nameEn },
    { label: t("Arabic name", "الاسم بالعربية"), value: shop.nameAr },
    { label: t("VAT company", "الشركة الضريبية"), value: `VAT ${shop.company.companySlot} — ${ar ? shop.company.nameAr : shop.company.nameEn}` },
    { label: t("Company code", "رمز الشركة"), value: shop.company.companyCode },
    { label: t("Company name (English)", "اسم الشركة بالإنجليزية"), value: shop.company.nameEn },
    { label: t("Company name (Arabic)", "اسم الشركة بالعربية"), value: shop.company.nameAr },
    { label: t("VAT TRN", "الرقم الضريبي"), value: shop.company.vatTrn },
    { label: t("CR number", "رقم السجل التجاري"), value: shop.company.crNumber },
    { label: t("Category (English)", "التصنيف بالإنجليزية"), value: shop.category.nameEn },
    { label: t("Category (Arabic)", "التصنيف بالعربية"), value: shop.category.nameAr },
    { label: t("Settlement type", "نوع التسوية"), value: settlementLabel(shop.settlementType, ar) },
    { label: t("Status", "الحالة"), value: shop.status === "ACTIVE" ? t("Active", "نشط") : t("Inactive", "غير نشط") },
    { label: t("Google Maps URL", "رابط خرائط جوجل"), value: shop.googleMapUrl ?? "—" },
    { label: t("Latitude", "خط العرض"), value: shop.latitude ?? "—" },
    { label: t("Longitude", "خط الطول"), value: shop.longitude ?? "—" },
    { label: t("Assigned shop managers", "مديرو الفروع المعينون"), value: shop.userAssignments.map(({ user }) =>
      `${user.fullName} (${user.username})${user.isActive ? "" : ` — ${t("Inactive", "غير نشط")}`}`).join(", ") || "—" },
    { label: t("Photo URL", "رابط الصورة"), value: shop.photoUrl ?? "—" },
    { label: t("Created", "تاريخ الإنشاء"), value: shop.createdAt.slice(0, 10) },
  ];
}

export async function exportShops(shops: Shop[], ar: boolean): Promise<void> {
  const example = shops[0];
  const labels = example ? shopRows(example, ar).map((row) => row.label) : [
    ar ? "رمز الفرع" : "Shop code", ar ? "الاسم بالإنجليزية" : "English name", ar ? "الاسم بالعربية" : "Arabic name",
  ];
  await exportToXlsx({
    fileName: shops.length === 1 ? `shop-${shops[0].shopCode}` : "shops", sheetName: "Shops",
    columns: labels.map((header, index) => ({ header, key: `field${index}`, width: 28 })),
    rows: shops.map((shop) => Object.fromEntries(shopRows(shop, ar).map((row, index) => [`field${index}`, row.value]))),
  });
}

export function shopErrorMessage(code: string, ar: boolean): string {
  const messages: Record<string, [string, string]> = {
    INVALID_INPUT: ["Please check the required fields.", "يرجى التحقق من الحقول المطلوبة."],
    INVALID_REFERENCE: ["Please select an existing VAT company and category.", "يرجى اختيار شركة ضريبية وتصنيف موجودين."],
    INVALID_COORDINATES: ["Enter both valid coordinates, with up to 7 decimal places.", "أدخل خطي العرض والطول بشكل صحيح وبحد أقصى 7 منازل عشرية."],
    INVALID_MAP_URL: ["Map URL must start with http:// or https://.", "يجب أن يبدأ رابط الخريطة بـ http:// أو https://."],
    DUPLICATE_SHOP_CODE: ["The shop code is already in use; try again.", "رمز الفرع مستخدم بالفعل؛ حاول مرة أخرى."],
    SHOP_CODE_EXHAUSTED: ["No more shop codes are available.", "لا تتوفر رموز فروع إضافية."],
    FILE_TOO_LARGE: ["The image is empty or too large.", "الصورة فارغة أو حجمها كبير جدًا."],
    INVALID_IMAGE_TYPE: ["Choose a supported image.", "اختر صورة مدعومة."],
    INVALID_IMAGE: ["The image is invalid or too large to decode.", "الصورة غير صالحة أو كبيرة جدًا للمعالجة."],
    PHOTO_UPLOAD_FAILED: ["Shop saved, but photo upload failed. Try saving again.", "تم حفظ الفرع، لكن تحميل الصورة فشل. حاول الحفظ مرة أخرى."],
    CONCURRENT_UPDATE: ["Another update occurred. Reload and try again.", "حدث تحديث آخر. أعد التحميل وحاول مجددًا."],
    SHOP_HAS_STAFF_HISTORY: ["The VAT company cannot be changed because this shop has leave or advance records.", "لا يمكن تغيير الشركة الضريبية لوجود سجلات إجازات أو سلف لهذا الفرع."],
    NOT_FOUND: ["Shop not found.", "الفرع غير موجود."],
    SERVER_ERROR: ["The request failed. Please try again.", "فشل الطلب. حاول مرة أخرى."],
  };
  if (code.startsWith("PHOTO_UPLOAD_FAILED:")) {
    return `${messages.PHOTO_UPLOAD_FAILED[ar ? 1 : 0]} ${(messages[code.slice(20)] ?? messages.SERVER_ERROR)[ar ? 1 : 0]}`;
  }
  return (messages[code] ?? messages.SERVER_ERROR)[ar ? 1 : 0];
}
