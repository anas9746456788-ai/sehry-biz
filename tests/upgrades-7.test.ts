import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Prisma } from "@prisma/client";
import { calculateGosi, validateWpsReconciliation } from "../lib/gosi";
import { validSaudiIban } from "../lib/payroll-wps";
import { parseCsv, validateImportRow, validateMoney } from "../lib/data-import";

test("GOSI Saudi, non-Saudi, cap and excluded calculations",()=>{
  const config={saudiEmployeeGosiRate:new Prisma.Decimal("9.75"),saudiEmployerGosiRate:new Prisma.Decimal("11.75"),nonSaudiEmployerGosiRate:new Prisma.Decimal("2"),gosiWageCap:new Prisma.Decimal("45000")};
  const saudi=calculateGosi({gosiExcluded:false,isSaudiNational:true,gosiWageOverride:null,basicSalary:new Prisma.Decimal("10000"),housingAllowance:new Prisma.Decimal("5000"),config});
  assert.equal(saudi.gosiWageBase.toFixed(2),"15000.00");
  assert.equal(saudi.gosiEmployeeShare.toFixed(2),"1462.50");
  assert.equal(saudi.gosiEmployerShare.toFixed(2),"1762.50");
  const nonSaudi=calculateGosi({gosiExcluded:false,isSaudiNational:false,gosiWageOverride:new Prisma.Decimal("50000"),basicSalary:new Prisma.Decimal("10000"),housingAllowance:new Prisma.Decimal("5000"),config});
  assert.equal(nonSaudi.gosiWageBase.toFixed(2),"45000.00");
  assert.equal(nonSaudi.gosiEmployeeShare.toFixed(2),"0.00");
  assert.equal(nonSaudi.gosiEmployerShare.toFixed(2),"900.00");
  const excluded=calculateGosi({gosiExcluded:true,isSaudiNational:true,gosiWageOverride:null,basicSalary:new Prisma.Decimal("10000"),housingAllowance:new Prisma.Decimal("5000"),config});
  assert.equal(excluded.gosiEmployeeShare.isZero()&&excluded.gosiEmployerShare.isZero(),true);
});

test("WPS validator, Saudi IBAN and opening balance debit-credit math",()=>{
  assert.equal(validSaudiIban("SA0000000000000000000001"),false);
  const valid=validateWpsReconciliation({basicSalary:new Prisma.Decimal("100"),housingAllowance:new Prisma.Decimal("20"),otherAllowances:new Prisma.Decimal("10"),totalDeductions:new Prisma.Decimal("30"),netSalary:new Prisma.Decimal("100")});
  assert.equal(valid,true);
  const rows=parseCsv("accountCode,debit,credit\n1010,100,0\n2010,0,100");
  assert.equal(rows.length,2);
  const debit=validateMoney("100")!,credit=validateMoney("100")!;
  assert.equal(debit.equals(credit),true);
});

test("employee import preview requires a positive basic salary",()=>{
  const row = { code: "EMP-1000", nameen: "Test", namear: "اختبار", shopcode: "S1", nationalityid: "1234567890", basic: "1.00" };
  assert.deepEqual(validateImportRow("EMPLOYEES", row), []);
  assert.deepEqual(validateImportRow("EMPLOYEES", { ...row, nationalid: row.nationalityid, nationalityid: "" }), []);
  for (const basic of ["", "0", "-500", "NaN", "0.001"]) {
    assert.ok(validateImportRow("EMPLOYEES", { ...row, basic }).some((error) => error.includes("Basic salary")));
  }
  assert.ok(validateImportRow("EMPLOYEES", { ...row, housing: "-1" }).some((error) => error.includes("housing")));
});

test("Upgrade 7 audit action literals fit 20 characters",()=>{
  const offenders:string[]=[];
  const walk=(dir:string)=>{
    for(const name of readdirSync(dir)){
      const path=join(dir,name);
      if(statSync(path).isDirectory()){walk(path);continue;}
      if(!/\.tsx?$/.test(path))continue;
      for(const match of readFileSync(path,"utf8").matchAll(/\baction:\s*"([A-Z_]+)"/g)){
        if(match[1].length>20)offenders.push(`${path}: ${match[1]}`);
      }
    }
  };
  for(const dir of ["app","lib","prisma"])walk(join(process.cwd(),dir));
  assert.deepEqual(offenders,[]);
});
