import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Prisma } from "@prisma/client";
import { parseCsvStatement, reconciliationDifference, smartMatchScore } from "../lib/bank-reconciliation";
import { assertBalancedJournal } from "../lib/gl-calculation";

test("CSV statement parsing rejects invalid rows and maps debit and credit", () => {
  const rows = parseCsvStatement("Date,Description,Reference,Debit,Credit\n2026-12-01,Bank fee,FEE-1,25.50,0\n2026-12-02,Customer receipt,INV-1,0,115.00");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].debitAmount.toFixed(2), "25.50");
  assert.equal(rows[1].creditAmount.toFixed(2), "115.00");
  assert.throws(() => parseCsvStatement("Date,Description,Debit,Credit\ninvalid,fee,10,20"));
});

test("Reconciliation difference and smart matching use exact amount", () => {
  const difference = reconciliationDifference("1000", "995");
  assert.equal(difference.toFixed(2), "5.00");
  assert.equal(reconciliationDifference("995", "995").isZero(), true);
  const line = { txnDate:new Date("2026-12-02T00:00:00Z"), description:"Settlement", referenceNo:"REF-10",
    debitAmount:new Prisma.Decimal(0), creditAmount:new Prisma.Decimal(500) };
  const score = smartMatchScore(line, { txnDate:new Date("2026-12-01T00:00:00Z"), referenceNo:"REF-10", amount:new Prisma.Decimal(500) });
  assert.ok(score >= 99);
  assert.equal(smartMatchScore(line, { txnDate:new Date("2026-12-01T00:00:00Z"), referenceNo:"REF-10", amount:new Prisma.Decimal(499) }), 0);
});

test("Bank fee adjustment journal is balanced and audit actions fit 20 characters", () => {
  const lines = [
    { accountCode:"6080", debit:new Prisma.Decimal(25), credit:new Prisma.Decimal(0), shopId:null, narration:"Bank charges" },
    { accountCode:"1020", debit:new Prisma.Decimal(0), credit:new Prisma.Decimal(25), shopId:null, narration:"Bank account" },
  ];
  assert.doesNotThrow(() => assertBalancedJournal(lines));
  const actions = ["BANK_ACCT_CREATE","BANK_ACCT_UPDATE","BANK_ACCT_DELETE","BANK_RECON_CREATE","BANK_RECON_FINAL","BANK_LINE_MATCH","BANK_LINE_UNMATCH","BANK_FEE_ADJUST","PERIOD_CREATE","PERIOD_LOCK","PERIOD_REOPEN"];
  assert.equal(actions.every((action) => action.length <= 20), true);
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
