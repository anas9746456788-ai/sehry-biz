import { PrismaClient } from '@prisma/client';
import { hash } from 'bcryptjs';
const prisma = new PrismaClient();

async function main() {
  // 1. Roles
  const adminRole = await prisma.role.upsert({
    where: { roleCode: 'FULL_ACCESS_ADMIN' },
    update: {},
    create: { roleCode: 'FULL_ACCESS_ADMIN', roleNameEn: 'Full Access Admin', roleNameAr: 'مدير النظام الكامل' },
  });
  await prisma.role.upsert({
    where: { roleCode: 'SHOP_MANAGER' },
    update: {},
    create: { roleCode: 'SHOP_MANAGER', roleNameEn: 'Shop Manager', roleNameAr: 'مدير الفرع' },
  });

  const existingAdmin = await prisma.user.findUnique({ where: { username: 'admin' }, select: { id: true } });
  if (!existingAdmin && process.env.NODE_ENV === 'production') {
    throw new Error('The default development admin cannot be created in production.');
  }
  if (!existingAdmin) {
    await prisma.user.upsert({
      where: { username: 'admin' },
      update: {},
      create: {
        username: 'admin',
        fullName: 'System Administrator',
        passwordHash: await hash('Admin@1234', 12),
        roleId: adminRole.id,
      },
    });
  }

  // 2. Bilingual Chart of Accounts (1000 - 6000)
  const accounts = [
    { accountCode: '1010', nameEn: 'Store Cash', nameAr: 'صندوق الفرع', accountType: 'ASSET', isSystemAccount: true },
    { accountCode: '1020', nameEn: 'Bank & POS Card Receivable', nameAr: 'البنك ومستحقات نقاط البيع', accountType: 'ASSET', isSystemAccount: true },
    { accountCode: '1030', nameEn: 'Input VAT Receivable (15%)', nameAr: 'ضريبة المدخلات المستردة 15%', accountType: 'ASSET', isSystemAccount: true },
    { accountCode: '1040', nameEn: 'Employee Advances Receivable', nameAr: 'سلف الموظفين', accountType: 'ASSET', isSystemAccount: true },
    { accountCode: '2010', nameEn: 'Supplier Accounts Payable', nameAr: 'ذمم الموردين الدائنة', accountType: 'LIABILITY', isSystemAccount: true },
    { accountCode: '2020', nameEn: 'Output VAT Payable (15%)', nameAr: 'ضريبة المخرجات المستحقة 15%', accountType: 'LIABILITY', isSystemAccount: true },
    { accountCode: '2030', nameEn: 'Net Salaries Payable', nameAr: 'الرواتب المستحقة', accountType: 'LIABILITY', isSystemAccount: true },
    { accountCode: '2040', nameEn: 'GOSI Payable', nameAr: 'مستحقات التأمينات الاجتماعية', accountType: 'LIABILITY', isSystemAccount: true },
    { accountCode: '3010', nameEn: 'Owner Capital & Retained Earnings', nameAr: 'رأس المال والأرباح المبقاة', accountType: 'EQUITY', isSystemAccount: true },
    { accountCode: '4010', nameEn: 'POS Sales Revenue', nameAr: 'إيرادات المبيعات', accountType: 'REVENUE', isSystemAccount: true },
    { accountCode: '5010', nameEn: 'Purchases & COGS', nameAr: 'المشتريات وتكلفة البضاعة', accountType: 'COGS', isSystemAccount: true },
    { accountCode: '5020', nameEn: 'Bank Card MDR Charges', nameAr: 'عمولات مدى والبطاقات البنكية', accountType: 'COGS', isSystemAccount: true },
    { accountCode: '6010', nameEn: 'Salaries & Wages Expense', nameAr: 'مصروف الرواتب والأجور', accountType: 'EXPENSE', isSystemAccount: true },
    { accountCode: '6020', nameEn: 'Shop Rent Expense', nameAr: 'إيجارات الفروع', accountType: 'EXPENSE', isSystemAccount: false },
    { accountCode: '6030', nameEn: 'Iqama & Government Fees', nameAr: 'رسوم الإقامات والرسوم الحكومية', accountType: 'EXPENSE', isSystemAccount: false },
    { accountCode: '6040', nameEn: 'Electricity & Utilities', nameAr: 'الكهرباء والمرافق', accountType: 'EXPENSE', isSystemAccount: false },
    { accountCode: '6050', nameEn: 'Vehicle Fuel & Maintenance', nameAr: 'وقود وصيانة المركبات', accountType: 'EXPENSE', isSystemAccount: false },
  ];

  for (const acc of accounts) {
    await prisma.chartOfAccount.upsert({
      where: { accountCode: acc.accountCode },
      update: {},
      create: acc,
    });
  }

  // 3. Default A4 33-Label Sticker Template (70 x 25.4 mm)
  await prisma.labelPrintTemplate.upsert({
    where: { templateCode: 'A4_33_70x25_4MM' },
    update: {},
    create: {
      templateCode: 'A4_33_70x25_4MM',
      templateName: 'A4 33-Labels (70 x 25.4 mm)',
      pageWidthMm: 210, pageHeightMm: 297,
      colsCount: 3, rowsCount: 11,
      labelWidthMm: 70, labelHeightMm: 25.4,
      marginTopMm: 8.8, marginBottomMm: 8.8, marginLeftMm: 0,
      gapHorizontalMm: 0, gapVerticalMm: 0,
      isDefault: true,
    },
  });

  // 4. Default Shop Categories
  const shopCats = [
    { nameEn: 'Restaurant', nameAr: 'مطعم' },
    { nameEn: 'Cafeteria', nameAr: 'كافتيريا' },
    { nameEn: 'Supermarket', nameAr: 'سوبر ماركت' },
  ];
  for (const c of shopCats) {
    await prisma.shopCategory.upsert({ where: { nameEn: c.nameEn }, update: {}, create: c });
  }
}

main().finally(() => prisma.$disconnect());