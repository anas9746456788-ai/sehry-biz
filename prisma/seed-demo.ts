import { Prisma, PrismaClient } from "@prisma/client";
import { compare, hash } from "bcryptjs";
import { calculateBill } from "../lib/bills-calc";
import { calculateSales, type SalesAmounts } from "../lib/sales-calc";
import { saudiToday } from "../lib/expiry";
import { serializePassportAddress } from "../lib/passport-address";
import { nextEmployeeCode } from "../lib/employees";
import { nextVehicleCode } from "../lib/vehicles";
import { nextExpenseCode } from "../lib/expenses";
import { seedDefaultSalesChannels } from "../lib/sales-channel-defaults";

const prisma = new PrismaClient();
const password = "Manager@1234";
const day = 86_400_000;
const dateOffset = (date: Date, days: number) => new Date(date.getTime() + days * day);

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Demo data cannot be seeded in production.");
  }
  const passwordHash = await hash(password, 12);
  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(734298151)`;
    const admin = await tx.user.findUnique({ where: { username: "admin" }, include: { role: true } });
    if (!admin || admin.role.roleCode !== "FULL_ACCESS_ADMIN") {
      throw new Error("Run the base seed first to create the admin account.");
    }
    const role = await tx.role.upsert({
      where: { roleCode: "SHOP_MANAGER" }, update: {},
      create: { roleCode: "SHOP_MANAGER", roleNameEn: "Shop Manager", roleNameAr: "مدير الفرع" },
    });

    const companies = [];
    for (const data of [
      { companySlot: 1, companyCode: "DEMO-VAT-1", nameEn: "Najd Hospitality Demo", nameAr: "نجد للضيافة التجريبية", vatTrn: "300000000000013", crNumber: "DEMO-101000001" },
      { companySlot: 2, companyCode: "DEMO-VAT-2", nameEn: "Hijaz Catering Demo", nameAr: "الحجاز للتموين التجريبي", vatTrn: "300000000000023", crNumber: "DEMO-101000002" },
    ]) {
      const company = await tx.company.upsert({ where: { companySlot: data.companySlot }, update: {}, create: data });
      if (company.status !== "ACTIVE") throw new Error(`Company slot ${data.companySlot} must be active.`);
      await seedDefaultSalesChannels(tx, company.id);
      companies.push(company);
    }

    const shopCategory = await tx.shopCategory.upsert({
      where: { nameEn: "Demo Restaurants" }, update: {},
      create: { nameEn: "Demo Restaurants", nameAr: "مطاعم تجريبية" },
    });
    const position = await tx.jobPosition.upsert({
      where: { nameEn: "Demo Operations" }, update: {},
      create: { nameEn: "Demo Operations", nameAr: "العمليات التجريبية" },
    });
    const nationality = await tx.nationality.upsert({
      where: { nameEn: "Pakistan" }, update: {},
      create: { nameEn: "Pakistan", nameAr: "باكستان", isoCode: "PK" },
    });
    const account = await tx.chartOfAccount.upsert({
      where: { accountCode: "DEMO-EXP" }, update: {},
      create: { accountCode: "DEMO-EXP", nameEn: "Demo Expenses", nameAr: "مصروفات تجريبية", accountType: "EXPENSE" },
    });
    const categories = [];
    for (const category of [
      { nameEn: "Demo Shop Supplies", nameAr: "مستلزمات الفروع التجريبية" },
      { nameEn: "Demo Rent and Fees", nameAr: "الإيجار والرسوم التجريبية" },
      { nameEn: "Demo Utilities", nameAr: "المرافق التجريبية" },
    ]) {
      const row = await tx.expenseCategory.upsert({
        where: { nameEn: category.nameEn }, update: {}, create: { ...category, coaAccountId: account.id },
      });
      if (!row.isActive) throw new Error(`Expense category ${category.nameEn} must be active.`);
      categories.push(row);
    }
    const shops = [];
    for (const [index, item] of [
      { nameEn: "Demo Riyadh Olaya", nameAr: "تجريبي - الرياض العليا", company: 0 },
      { nameEn: "Demo Jeddah Corniche", nameAr: "تجريبي - جدة الكورنيش", company: 1 },
      { nameEn: "Demo Riyadh Malaz", nameAr: "تجريبي - الرياض الملز", company: 0 },
    ].entries()) {
      const shopCode = `DEMO-SHP-0${index + 1}`;
      const existing = await tx.shop.findUnique({ where: { shopCode } });
      if (existing && (existing.nameEn !== item.nameEn || existing.companyId !== companies[item.company].id || existing.status !== "ACTIVE")) {
        throw new Error(`Shop ${shopCode} conflicts with the demo seed.`);
      }
      shops.push(existing ?? await tx.shop.create({ data: {
        shopCode, nameEn: item.nameEn, nameAr: item.nameAr, companyId: companies[item.company].id,
        categoryId: shopCategory.id, settlementType: "OWN_STORE",
      } }));
    }

    const managers = [];
    for (let index = 0; index < 2; index++) {
      const username = `manager${index + 1}`, fullName = `Demo Manager ${index + 1}`;
      const existing = await tx.user.findUnique({ where: { username } });
      if (existing && existing.fullName !== fullName) throw new Error(`User ${username} is not a demo account; it was not changed.`);
      const needsPassword = !existing || !await compare(password, existing.passwordHash);
      const user = await tx.user.upsert({
        where: { username },
        create: { username, fullName, passwordHash, roleId: role.id, isActive: true },
        update: { ...(needsPassword ? { passwordHash } : {}), roleId: role.id, isActive: true },
      });
      await tx.userShopAssignment.deleteMany({ where: { userId: user.id, shopId: { not: shops[index].id } } });
      await tx.userShopAssignment.upsert({
        where: { userId_shopId: { userId: user.id, shopId: shops[index].id } },
        create: { userId: user.id, shopId: shops[index].id }, update: {},
      });
      managers.push(user);
    }

    const firstEmployee = await tx.employee.findUnique({ where: { nationalIdNo: "2999000001" } });
    if (firstEmployee && firstEmployee.nameEn !== "Ahmed Khan") throw new Error("Demo employee ID conflicts with existing data.");
    const today = firstEmployee ? saudiToday(firstEmployee.createdAt) : saudiToday();
    const employees = [];
    const employeeNames = [
      ["Ahmed Khan", "أحمد خان"], ["Muhammad Ali", "محمد علي"], ["Bilal Ahmed", "بلال أحمد"],
      ["Omar Farooq", "عمر فاروق"], ["Hassan Raza", "حسن رضا"], ["Usman Tariq", "عثمان طارق"],
      ["Yusuf Khan", "يوسف خان"], ["Hamza Malik", "حمزة مالك"],
    ];
    for (const [index, [nameEn, nameAr]] of employeeNames.entries()) {
      const shop = shops[[0, 0, 0, 1, 1, 1, 2, 2][index]];
      const nationalIdNo = `2999000${String(index + 1).padStart(3, "0")}`;
      const existing = await tx.employee.findUnique({ where: { nationalIdNo } });
      if (existing && existing.nameEn !== nameEn) {
        throw new Error(`Employee ID ${nationalIdNo} conflicts with the demo seed.`);
      }
      const expiry = [-2, 2, 10, 90][index % 4];
      employees.push(existing ?? await tx.employee.create({ data: {
        empCode: await nextEmployeeCode(tx), shopId: shop.id, nameEn, nameAr, nationalityId: nationality.id, jobPositionId: position.id,
        phone: `05010000${String(index + 1).padStart(2, "0")}`,
        nationalIdNo,
        passportNo: `DEMO-P${String(index + 1).padStart(3, "0")}`,
        saudiIdExp: dateOffset(today, expiry), baladiyaExp: dateOffset(today, [-2, 2, 10, 90][(index + 1) % 4]),
        passportExp: dateOffset(today, [-2, 2, 10, 90][(index + 2) % 4]),
        passportAddress: serializePassportAddress({
          house: `${index + 10} Garden House`, street: "Main Market Road", city: "Lahore", district: "Lahore",
          state: "Punjab", country: "Pakistan", emergencyName: "Family Contact",
          emergencyPhone: `9230012345${String(index + 1).padStart(2, "0")}`, legacy: "",
        }),
        passportZipCode: "54000", isExternal: index === 7,
        ...(index === 7 ? { extEmployerName: "Demo Staffing", extEmployerPhone: "0502000001", careOfDetails: "Demo coordinator", careOfPhone: "0502000002" } : {}),
        basicSalary: 2500 + index * 100, housingAllowance: 500, transportAllowance: 300,
        approvalStatus: "APPROVED", submittedBy: admin.id, approvedBy: admin.id, approvedAt: new Date(),
      } }));
    }
    const transferRemark = "Demo completed transfer";
    if (!await tx.employeeTransfer.findFirst({ where: { empId: employees[6].id, remarks: transferRemark } })) {
      await tx.employeeTransfer.create({ data: {
        empId: employees[6].id, fromShopId: shops[0].id, toShopId: shops[2].id,
        oldStatus: "ACTIVE", newStatus: "ACTIVE", effectiveDate: dateOffset(today, -10),
        changedBy: admin.id, remarks: transferRemark,
      } });
    }

    for (let index = 0; index < 4; index++) {
      const shop = shops[[0, 1, 2, 0][index]];
      const numberPlateEn = `DEMO ${7100 + index}`;
      const existing = await tx.vehicle.findUnique({ where: { numberPlateEn } });
      if (existing && existing.numberPlateAr !== `تجريبي ${7100 + index}`) throw new Error(`Vehicle ${numberPlateEn} conflicts with the demo seed.`);
      if (!existing) await tx.vehicle.create({ data: {
        vehicleCode: await nextVehicleCode(tx), companyId: shop.companyId, shopId: shop.id, driverEmpId: employees[[0, 3, 6, 1][index]].id,
        numberPlateEn, numberPlateAr: `تجريبي ${7100 + index}`,
        istimaraExp: dateOffset(today, [-1, 2, 9, 100][index]),
        tameenExp: dateOffset(today, [60, 10, 2, -3][index]),
        fahasExp: dateOffset(today, [8, 80, 90, 2][index]),
        operatingCardExp: dateOffset(today, [90, 60, 12, 100][index]),
      } });
    }

    const suppliers = [];
    for (const [index, [nameEn, nameAr]] of [
      ["Demo Najd Food Supplies", "تجريبي - نجد للمواد الغذائية"],
      ["Demo Fresh Produce", "تجريبي - الخضار الطازجة"],
      ["Demo Packaging Company", "تجريبي - شركة التغليف"],
      ["Demo Maintenance Supplies", "تجريبي - مستلزمات الصيانة"],
    ].entries()) {
      const vatTrn = `3000000000001${index + 1}3`;
      const existing = await tx.supplier.findUnique({ where: { vatTrn } });
      if (existing && nameEn !== existing.nameEn) throw new Error(`Supplier VAT ${vatTrn} conflicts with the demo seed.`);
      suppliers.push(existing ?? await tx.supplier.create({ data: {
        nameEn, nameAr, vatTrn, phone: `05030000${String(index + 1).padStart(2, "0")}`,
        address: "Riyadh, Saudi Arabia", creditDays: 30,
      } }));
    }

    const rates = [{ cardType: "MADA", pct: "0.800" }, { cardType: "VISA", pct: "2.000" }, { cardType: "MASTERCARD", pct: "2.000" }];
    for (const company of companies) {
      for (const rate of rates) {
        const existing = await tx.cardMdrRate.findFirst({
          where: { companyId: company.id, cardType: rate.cardType, effectiveFrom: { lte: dateOffset(today, -3) } },
          orderBy: [{ effectiveFrom: "desc" }, { id: "desc" }],
        });
        if (existing && !existing.vatPct.equals(15)) throw new Error(`Existing ${rate.cardType} rate has unsupported VAT.`);
        if (!existing) await tx.cardMdrRate.create({ data: {
          companyId: company.id, cardType: rate.cardType, defaultRatePct: rate.pct,
          vatPct: "15.00", effectiveFrom: dateOffset(today, -3),
        } });
      }
    }

    for (let index = 0; index < 8; index++) {
      const shop = shops[index % 3], saleDate = dateOffset(today, -Math.floor(index / 3));
      const existing = await tx.dailyPosSale.findUnique({ where: { shopId_saleDate: { shopId: shop.id, saleDate } } });
      if (existing) continue;
      const configured = await tx.cardMdrRate.findMany({
        where: { companyId: shop.companyId, effectiveFrom: { lte: saleDate } },
        orderBy: [{ effectiveFrom: "desc" }, { id: "desc" }],
      });
      const card = (type: string, amount: string) => {
        const rate = configured.find((item) => item.cardType === type);
        if (!rate || !rate.vatPct.equals(15)) throw new Error(`Missing supported ${type} rate.`);
        return { amount, ratePct: rate.defaultRatePct.toFixed(3), vatPct: "15" };
      };
      const empty = { amount: "0", ratePct: "0", vatPct: "15" };
      const input: SalesAmounts = { cash: String(800 + index * 75), cards: {
        MADA: card("MADA", String(1100 + index * 80)), VISA: card("VISA", String(450 + index * 35)),
        MASTERCARD: card("MASTERCARD", "200"), AMEX: empty, OTHER: empty,
      } };
      const totals = calculateSales(input);
      await tx.dailyPosSale.create({ data: {
        companyId: shop.companyId, shopId: shop.id, saleDate, cashAmt: input.cash,
        madaGross: input.cards.MADA.amount, madaRatePct: input.cards.MADA.ratePct,
        visaGross: input.cards.VISA.amount, visaRatePct: input.cards.VISA.ratePct,
        mcGross: input.cards.MASTERCARD.amount, mcRatePct: input.cards.MASTERCARD.ratePct,
        totalGross: totals.totalGross, outputVat: totals.outputVat, totalMdrFee: totals.totalMdrFee,
        mdrInputVat: totals.mdrInputVat, netSettlement: totals.netSettlement,
        isLocked: index % 3 === 0, postedBy: admin.id,
      } });
    }

    for (let index = 0; index < 6; index++) {
      const shop = shops[index % 3], supplier = suppliers[index % suppliers.length];
      const billNumber = `DEMO-BILL-0${index + 1}`;
      const totals = calculateBill(String(300 + index * 125), "NET", index % 3 !== 0);
      await tx.purchaseBill.upsert({
        where: { supplierId_billNumber_companyId: { supplierId: supplier.id, billNumber, companyId: shop.companyId } },
        update: {}, create: {
          companyId: shop.companyId, shopId: shop.id, supplierId: supplier.id, billNumber,
          billDate: dateOffset(today, -index), amountExclTax: totals.net, taxAmount: totals.tax,
          totalAmount: totals.gross, paidAmount: totals.gross, balanceDue: "0",
          paymentMethod: index % 2 ? "TRANSFER" : "CASH", paymentStatus: "PAID",
          isLocked: index % 3 === 0, createdBy: admin.id,
        },
      });
    }
    for (let index = 0; index < 8; index++) {
      const shop = index < 6 ? shops[index % 3] : null;
      const companyId = shop?.companyId ?? companies[index % 2].id;
      const refNo = `DEMO-RCPT-0${index + 1}`;
      const existing = await tx.companyExpense.findFirst({ where: { refNo } });
      if (existing && (existing.remarks !== "Demo expense / مصروف تجريبي" || existing.createdBy !== admin.id)) {
        throw new Error(`Expense reference ${refNo} conflicts with the demo seed.`);
      }
      const totals = calculateBill(String(100 + index * 75), "NET", index % 2 === 0);
      if (!existing) await tx.companyExpense.create({
        data: {
          expenseCode: await nextExpenseCode(tx), companyId, shopId: shop?.id ?? null, categoryId: categories[index % categories.length].id,
          refNo, expenseDate: dateOffset(today, -index),
          amountExclVat: totals.net, vatAmount: totals.tax, totalAmount: totals.gross,
          paymentMethod: index % 2 ? "TRANSFER" : "CASH", paidBy: "Demo operations",
          remarks: "Demo expense / مصروف تجريبي", isLocked: index % 4 === 0, createdBy: admin.id,
        },
      });
    }
    return { shops, managers, companies };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 120_000 });

  console.log("Demo seed complete. Demo manager passwords and assignments are reset on each run.");
  console.table(result.managers.map((manager, index) => ({
    username: manager.username, password, shop: result.shops[index].nameEn,
    company: `VAT ${result.companies[index].companySlot}`,
  })));
}

main().catch((error: unknown) => {
  console.error("Demo seed failed:", error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
