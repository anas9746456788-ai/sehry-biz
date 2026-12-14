import { PrismaClient } from '@prisma/client';
import { hash } from 'bcryptjs';
import { seedDefaultSalesChannels } from '../lib/sales-channel-defaults';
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
  const accountantRole = await prisma.role.upsert({
    where: { roleCode: 'ACCOUNTANT' },
    update: {},
    create: { roleCode: 'ACCOUNTANT', roleNameEn: 'Accountant', roleNameAr: 'محاسب' },
  });

  const existingAdmin = await prisma.user.findUnique({ where: { username: 'admin' }, select: { id: true } });
  if (!existingAdmin && process.env.NODE_ENV !== 'production') {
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

  // Dev-only accountant with all-company access; production bootstrap stays admin-only.
  if (process.env.NODE_ENV !== 'production' &&
      !(await prisma.user.findUnique({ where: { username: 'accountant1' }, select: { id: true } }))) {
    await prisma.user.create({
      data: {
        username: 'accountant1',
        fullName: 'Dev Accountant',
        passwordHash: await hash('Accountant@1234', 12),
        roleId: accountantRole.id,
      },
    });
  }

  // 2. Bilingual Chart of Accounts (1000 - 6000)
  const accounts = [
    { accountCode: '1010', nameEn: 'Store Cash', nameAr: 'صندوق الفرع', accountType: 'ASSET', isSystemAccount: true },
    { accountCode: '1020', nameEn: 'Bank & POS Card Receivable', nameAr: 'البنك ومستحقات نقاط البيع', accountType: 'ASSET', isSystemAccount: true },
    { accountCode: '1030', nameEn: 'Input VAT Receivable (15%)', nameAr: 'ضريبة المدخلات المستردة 15%', accountType: 'ASSET', isSystemAccount: true },
    { accountCode: '1040', nameEn: 'Employee Advances Receivable', nameAr: 'سلف الموظفين', accountType: 'ASSET', isSystemAccount: true },
    { accountCode: '1050', nameEn: 'COD Receivable', nameAr: 'ذمم الدفع عند الاستلام', accountType: 'ASSET', isSystemAccount: true },
    { accountCode: '1060', nameEn: 'Delivery App Receivable', nameAr: 'ذمم تطبيقات التوصيل', accountType: 'ASSET', isSystemAccount: true },
    { accountCode: '1070', nameEn: 'Accounts Receivable (A/R)', nameAr: 'ذمم العملاء الآجلة (A/R)', accountType: 'ASSET', isSystemAccount: true },
    { accountCode: '2010', nameEn: 'Accounts Payable (A/P)', nameAr: 'ذمم الموردين الدائنة (A/P)', accountType: 'LIABILITY', isSystemAccount: true },
    { accountCode: '2020', nameEn: 'Output VAT Payable (15%)', nameAr: 'ضريبة المخرجات المستحقة 15%', accountType: 'LIABILITY', isSystemAccount: true },
    { accountCode: '2030', nameEn: 'Net Salaries Payable', nameAr: 'الرواتب المستحقة', accountType: 'LIABILITY', isSystemAccount: true },
    { accountCode: '2040', nameEn: 'GOSI Payable', nameAr: 'مستحقات التأمينات الاجتماعية', accountType: 'LIABILITY', isSystemAccount: true },
    { accountCode: '3010', nameEn: 'Owner Capital & Retained Earnings', nameAr: 'رأس المال والأرباح المبقاة', accountType: 'EQUITY', isSystemAccount: true },
    { accountCode: '4010', nameEn: 'POS Sales Revenue', nameAr: 'إيرادات المبيعات', accountType: 'REVENUE', isSystemAccount: true },
    { accountCode: '5010', nameEn: 'Purchases & COGS', nameAr: 'المشتريات وتكلفة البضاعة', accountType: 'COGS', isSystemAccount: true },
    { accountCode: '5020', nameEn: 'Bank Card MDR Charges', nameAr: 'عمولات مدى والبطاقات البنكية', accountType: 'COGS', isSystemAccount: true },
    { accountCode: '5030', nameEn: 'Delivery Commission Expense', nameAr: 'مصروف عمولات التوصيل', accountType: 'COGS', isSystemAccount: true },
    { accountCode: '6010', nameEn: 'Salaries & Wages Expense', nameAr: 'مصروف الرواتب والأجور', accountType: 'EXPENSE', isSystemAccount: true },
    { accountCode: '6020', nameEn: 'Shop Rent Expense', nameAr: 'إيجارات الفروع', accountType: 'EXPENSE', isSystemAccount: false },
    { accountCode: '6030', nameEn: 'Iqama & Government Fees', nameAr: 'رسوم الإقامات والرسوم الحكومية', accountType: 'EXPENSE', isSystemAccount: false },
    { accountCode: '6040', nameEn: 'Electricity & Utilities', nameAr: 'الكهرباء والمرافق', accountType: 'EXPENSE', isSystemAccount: false },
    { accountCode: '6050', nameEn: 'Vehicle Fuel & Maintenance', nameAr: 'وقود وصيانة المركبات', accountType: 'EXPENSE', isSystemAccount: false },
    { accountCode: '6060', nameEn: 'Settlement Fee Adjustment', nameAr: 'تسويات رسوم التحصيل', accountType: 'EXPENSE', isSystemAccount: true },
    { accountCode: '6070', nameEn: 'Cash Short & Over', nameAr: 'عجز وزيادة النقدية', accountType: 'EXPENSE', isSystemAccount: true },
    { accountCode: '6080', nameEn: 'Bank Charges Expense', nameAr: 'مصروف رسوم البنك', accountType: 'EXPENSE', isSystemAccount: true },
    { accountCode: '6081', nameEn: 'GOSI Employer Contribution Expense', nameAr: 'مصروف اشتراك صاحب العمل في التأمينات الاجتماعية', accountType: 'EXPENSE', isSystemAccount: true },
  ];

  for (const acc of accounts) {
    await prisma.chartOfAccount.upsert({
      where: { accountCode: acc.accountCode },
      update: { nameEn: acc.nameEn, nameAr: acc.nameAr, accountType: acc.accountType, isSystemAccount: acc.isSystemAccount },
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

  const banks = [
    { nameEn: 'Al Rajhi Bank', nameAr: 'مصرف الراجحي', wpsBankCode: '80' },
    { nameEn: 'Saudi National Bank', nameAr: 'البنك الأهلي السعودي', wpsBankCode: '10' },
    { nameEn: 'Riyad Bank', nameAr: 'بنك الرياض', wpsBankCode: '20' },
    { nameEn: 'Alinma Bank', nameAr: 'مصرف الإنماء', wpsBankCode: '05' },
    { nameEn: 'Arab National Bank', nameAr: 'البنك العربي الوطني', wpsBankCode: '30' },
    { nameEn: 'Bank Albilad', nameAr: 'بنك البلاد', wpsBankCode: '15' },
    { nameEn: 'Bank AlJazira', nameAr: 'بنك الجزيرة', wpsBankCode: '60' },
    { nameEn: 'SAB', nameAr: 'البنك السعودي الأول', wpsBankCode: '45' },
  ];
  for (const bank of banks) {
    await prisma.bank.upsert({ where: { nameEn: bank.nameEn }, update: {}, create: bank });
  }

  const positions = [
    { nameEn: 'Shop Manager', nameAr: 'مدير فرع' },
    { nameEn: 'Cashier', nameAr: 'أمين صندوق' },
    { nameEn: 'Head Chef', nameAr: 'رئيس الطهاة' },
    { nameEn: 'Cook', nameAr: 'طباخ' },
    { nameEn: 'Kitchen Helper', nameAr: 'مساعد مطبخ' },
    { nameEn: 'Waiter / Server', nameAr: 'نادل / مقدم طعام' },
    { nameEn: 'Delivery Driver', nameAr: 'سائق توصيل' },
    { nameEn: 'Driver', nameAr: 'سائق' },
    { nameEn: 'Cleaner / Helper', nameAr: 'عامل نظافة / مساعد' },
    { nameEn: 'Salesman', nameAr: 'بائع' },
    { nameEn: 'Storekeeper', nameAr: 'أمين مستودع' },
    { nameEn: 'Supervisor', nameAr: 'مشرف' },
    { nameEn: 'Grill Master / Butcher', nameAr: 'معلم مشويات / جزار' },
    { nameEn: 'Accountant', nameAr: 'محاسب' },
    { nameEn: 'Office Staff', nameAr: 'موظف إداري' },
    { nameEn: 'Other', nameAr: 'أخرى' },
  ];
  for (const position of positions) {
    await prisma.jobPosition.upsert({ where: { nameEn: position.nameEn }, update: {}, create: position });
  }
  const departments = [
    { nameEn: 'Operations', nameAr: 'العمليات' },
    { nameEn: 'Kitchen', nameAr: 'المطبخ' },
    { nameEn: 'Delivery', nameAr: 'التوصيل' },
    { nameEn: 'Sales & Counter', nameAr: 'المبيعات وخدمة العملاء' },
    { nameEn: 'Administration', nameAr: 'الإدارة' },
    { nameEn: 'Finance & Accounts', nameAr: 'المالية والحسابات' },
  ];
  for (const department of departments) {
    await prisma.department.upsert({ where: { nameEn: department.nameEn }, update: {}, create: department });
  }

  const nationalities = [
    { nameEn: 'Saudi Arabia', nameAr: 'المملكة العربية السعودية', isoCode: 'SA' },
    { nameEn: 'India', nameAr: 'الهند', isoCode: 'IN' },
    { nameEn: 'Pakistan', nameAr: 'باكستان', isoCode: 'PK' },
    { nameEn: 'Bangladesh', nameAr: 'بنغلاديش', isoCode: 'BD' },
    { nameEn: 'Egypt', nameAr: 'مصر', isoCode: 'EG' },
    { nameEn: 'Yemen', nameAr: 'اليمن', isoCode: 'YE' },
    { nameEn: 'Philippines', nameAr: 'الفلبين', isoCode: 'PH' },
    { nameEn: 'Nepal', nameAr: 'نيبال', isoCode: 'NP' },
    { nameEn: 'Sudan', nameAr: 'السودان', isoCode: 'SD' },
    { nameEn: 'Syria', nameAr: 'سوريا', isoCode: 'SY' },
    { nameEn: 'Jordan', nameAr: 'الأردن', isoCode: 'JO' },
    { nameEn: 'Sri Lanka', nameAr: 'سريلانكا', isoCode: 'LK' },
    { nameEn: 'Indonesia', nameAr: 'إندونيسيا', isoCode: 'ID' },
    { nameEn: 'Ethiopia', nameAr: 'إثيوبيا', isoCode: 'ET' },
    { nameEn: 'Uganda', nameAr: 'أوغندا', isoCode: 'UG' },
    { nameEn: 'Kenya', nameAr: 'كينيا', isoCode: 'KE' },
    { nameEn: 'Lebanon', nameAr: 'لبنان', isoCode: 'LB' },
    { nameEn: 'Palestine', nameAr: 'فلسطين', isoCode: 'PS' },
    { nameEn: 'Morocco', nameAr: 'المغرب', isoCode: 'MA' },
    { nameEn: 'Tunisia', nameAr: 'تونس', isoCode: 'TN' },
    { nameEn: 'Turkey', nameAr: 'تركيا', isoCode: 'TR' },
    { nameEn: 'Myanmar', nameAr: 'ميانمار', isoCode: 'MM' },
    { nameEn: 'Afghanistan', nameAr: 'أفغانستان', isoCode: 'AF' },
    { nameEn: 'UAE', nameAr: 'الإمارات العربية المتحدة', isoCode: 'AE' },
    { nameEn: 'Kuwait', nameAr: 'الكويت', isoCode: 'KW' },
    { nameEn: 'Bahrain', nameAr: 'البحرين', isoCode: 'BH' },
    { nameEn: 'Oman', nameAr: 'عُمان', isoCode: 'OM' },
  ];
  for (const nationality of nationalities) {
    await prisma.nationality.upsert({ where: { nameEn: nationality.nameEn }, update: {}, create: nationality });
  }

  const expenseCategories = [
    { nameEn: 'Shop Rent', nameAr: 'إيجارات الفروع', accountCode: '6020' },
    { nameEn: 'Iqama & Government Fees', nameAr: 'رسوم الإقامات والرسوم الحكومية', accountCode: '6030' },
    { nameEn: 'Electricity & Utilities', nameAr: 'الكهرباء والمرافق', accountCode: '6040' },
    { nameEn: 'Vehicle Fuel & Maintenance', nameAr: 'وقود وصيانة المركبات', accountCode: '6050' },
  ];
  for (const { accountCode, ...category } of expenseCategories) {
    const account = await prisma.chartOfAccount.findUniqueOrThrow({ where: { accountCode } });
    await prisma.expenseCategory.upsert({
      where: { nameEn: category.nameEn },
      update: {},
      create: { ...category, coaAccountId: account.id },
    });
  }

  const adminUser = await prisma.user.findFirst({
    where: { role: { roleCode: 'FULL_ACCESS_ADMIN' } },
    select: { id: true },
  });
  const companies = await prisma.company.findMany({ select: { id: true } });
  for (const company of companies) {
    await prisma.companyPayrollConfig.upsert({
      where: { companyId: company.id },
      update: {},
      create: {
        companyId: company.id,
        saudiEmployeeGosiRate: '9.75',
        saudiEmployerGosiRate: '11.75',
        nonSaudiEmployerGosiRate: '2.00',
        gosiWageCap: '45000.00',
        defaultWpsBankFormat: 'MUDAD_STANDARD',
      },
    });
    if (adminUser) {
      await prisma.operationalAlertRule.upsert({
        where: { companyId: company.id },
        update: {},
        create: {
          companyId: company.id,
          cashVarianceThreshold: '50.00',
          codPendingMaxHours: 24,
          depositVerifyMaxHours: 48,
          missingSalesAlertEnabled: true,
          overdueBillAlertDays: 0,
          updatedById: adminUser.id,
        },
      });
    }
    for (const moduleCode of ['EXPENSE', 'PURCHASE_BILL', 'PARTY_PAYMENT'] as const) {
      await prisma.approvalWorkflowRule.upsert({
        where: { companyId_module: { companyId: company.id, module: moduleCode } },
        update: {},
        create: {
          companyId: company.id,
          module: moduleCode,
          minAmountThreshold: '0',
          requireAccountantStep: true,
          requireAdminStep: true,
          isActive: true,
        },
      });
    }
  }

  if (process.env.NODE_ENV !== 'production') {
    for (const company of companies) await seedDefaultSalesChannels(prisma, company.id);
  }
}


main().finally(() => prisma.$disconnect());