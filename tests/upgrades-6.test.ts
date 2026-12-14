import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Prisma } from "@prisma/client";
import { approvalTransition } from "../lib/approvals";

test("Approval state-machine transitions enforce role boundaries",()=>{
  assert.equal(approvalTransition("PENDING_ACCOUNTANT","ENDORSE","ACCOUNTANT"),"PENDING_ADMIN");
  assert.equal(approvalTransition("PENDING_ADMIN","APPROVE","FULL_ACCESS_ADMIN"),"APPROVED");
  assert.equal(approvalTransition("PENDING_ACCOUNTANT","APPROVE","FULL_ACCESS_ADMIN"),"APPROVED");
  assert.equal(approvalTransition("PENDING_ACCOUNTANT","REJECT","ACCOUNTANT"),"REJECTED");
  assert.throws(()=>approvalTransition("PENDING_ADMIN","APPROVE","ACCOUNTANT"),(error)=>error instanceof Error && "status" in error && error.status===403);
  assert.throws(()=>approvalTransition("APPROVED","APPROVE","FULL_ACCESS_ADMIN"),(error)=>error instanceof Error && "status" in error && error.status===409);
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
