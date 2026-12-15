import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Prisma } from "@prisma/client";
import { approvalTransition, assertApprovalStatus, parsePendingPaymentAllocations, paymentApprovalSummary } from "../lib/approvals";
import { fiscalPeriodLockKey } from "../lib/fiscal-period";

test("re-verified approval status rejects already-decided requests with 409",()=>{
  assert.doesNotThrow(()=>assertApprovalStatus("PENDING_ADMIN",["PENDING_ACCOUNTANT","PENDING_ADMIN"]));
  for(const [status,code] of [["APPROVED","DOUBLE_APPROVAL"],["REJECTED","DOUBLE_APPROVAL"],["CANCELLED","DOUBLE_APPROVAL"],["PENDING_ADMIN","INVALID_APPROVAL_TRANSITION"]] as const){
    assert.throws(()=>assertApprovalStatus(status,["PENDING_ACCOUNTANT"]),(error)=>error instanceof Error && "status" in error && error.status===409 && "code" in error && error.code===code);
  }
});

test("fiscal period lock key is shared by every date in the same company month",()=>{
  const company=BigInt(7);
  const key=fiscalPeriodLockKey(company,new Date("2026-12-01T00:00:00Z"));
  assert.equal(fiscalPeriodLockKey(company,new Date("2026-12-31T00:00:00Z")),key);
  assert.notEqual(fiscalPeriodLockKey(company,new Date("2027-01-01T00:00:00Z")),key);
  assert.notEqual(fiscalPeriodLockKey(BigInt(8),new Date("2026-12-15T00:00:00Z")),key);
});

test("Approval state-machine transitions enforce role boundaries",()=>{
  assert.equal(approvalTransition("PENDING_ACCOUNTANT","ENDORSE","ACCOUNTANT"),"PENDING_ADMIN");
  assert.equal(approvalTransition("PENDING_ADMIN","APPROVE","FULL_ACCESS_ADMIN"),"APPROVED");
  assert.equal(approvalTransition("PENDING_ACCOUNTANT","APPROVE","FULL_ACCESS_ADMIN"),"APPROVED");
  assert.equal(approvalTransition("PENDING_ACCOUNTANT","REJECT","ACCOUNTANT"),"REJECTED");
  assert.throws(()=>approvalTransition("PENDING_ADMIN","APPROVE","ACCOUNTANT"),(error)=>error instanceof Error && "status" in error && error.status===403);
  assert.throws(()=>approvalTransition("APPROVED","APPROVE","FULL_ACCESS_ADMIN"),(error)=>error instanceof Error && "status" in error && error.status===409);
});

test("pending payment allocations must be valid and match the payment total",()=>{
  const total = new Prisma.Decimal("30.00");
  const valid = JSON.stringify({ allocations: [{ billId: "12", allocatedAmount: "10.00" }, { billId: "13", allocatedAmount: "20.00" }] });
  assert.deepEqual(parsePendingPaymentAllocations(valid, "OUTGOING_AP", total), [
    { billId: "12", allocatedAmount: "10.00" }, { billId: "13", allocatedAmount: "20.00" },
  ]);
  assert.deepEqual(parsePendingPaymentAllocations({ allocations: [{ billId: "12", creditInvoiceId: null, allocatedAmount: "30" }] }, "OUTGOING_AP", total),
    [{ billId: "12", allocatedAmount: "30.00" }]);
  assert.deepEqual(parsePendingPaymentAllocations({ allocations: [{ creditInvoiceId: "21", allocatedAmount: "30" }] }, "INCOMING_AR", total),
    [{ creditInvoiceId: "21", allocatedAmount: "30.00" }]);
  for (const payload of ["{\"allocations\":[", "{}", '{"allocations":[]}',
    '{"allocations":[{"creditInvoiceId":"12","allocatedAmount":"30"}]}',
    '{"allocations":[{"billId":"12","creditInvoiceId":"13","allocatedAmount":"30"}]}',
    '{"allocations":[{"billId":"12","allocatedAmount":"-30"}]}']) {
    assert.throws(() => parsePendingPaymentAllocations(payload, "OUTGOING_AP", total),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "INVALID_PENDING_ALLOCATIONS");
  }
  assert.throws(() => parsePendingPaymentAllocations(valid, "OUTGOING_AP", new Prisma.Decimal("31")));
});

test("payment summaries preserve short legacy payloads and fail closed for long ones",()=>{
  const short = [{ billId: "1", allocatedAmount: "1.00" }];
  assert.deepEqual(parsePendingPaymentAllocations(paymentApprovalSummary(BigInt(1), short), "OUTGOING_AP", new Prisma.Decimal(1)), short);
  const long = Array.from({ length: 30 }, (_, index) => ({ billId: String(index + 1), allocatedAmount: "1.00" }));
  const fallback = paymentApprovalSummary(BigInt(1), long);
  assert.ok(fallback.length <= 500);
  const legacyParsed = JSON.parse(fallback) as { allocations: { allocatedAmount: string }[] };
  assert.equal(new Prisma.Decimal(legacyParsed.allocations[0].allocatedAmount).lte(0), true);
  assert.throws(() => parsePendingPaymentAllocations(fallback, "OUTGOING_AP", new Prisma.Decimal(30)));
});

test("Alert thresholds evaluate at inclusive boundaries",()=>{
  const threshold=new Prisma.Decimal("50");
  assert.equal(new Prisma.Decimal("-50").abs().gte(threshold),true);
  assert.equal(new Prisma.Decimal("-49.99").abs().gte(threshold),false);
  assert.equal(new Prisma.Decimal("50").gte(threshold),true);
});

test("Upgrade 6 audit action literals fit 20 characters",()=>{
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
