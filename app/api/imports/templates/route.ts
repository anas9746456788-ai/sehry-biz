import { ApiError, apiError } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";

export async function GET(request: Request) {
  await connection();
  try {
    await requireAdmin();
    const type=new URL(request.url).searchParams.get("type");
    const headers:Record<string,string[]>={
      EMPLOYEES:["code","nameEn","nameAr","nationalId","mobile","shopCode","joiningDate","saudi","basic","housing","otherAllowance","iban","bankCode"],
      SUPPLIERS:["code","nameEn","nameAr","vatTrn","mobile","paymentTermsDays","openingBalance"],
      CREDIT_CUSTOMERS:["code","nameEn","nameAr","vatTrn","mobile","paymentTermsDays","creditLimit","openingBalance"],
      OPENING_BALANCES:["accountCode","shopCode","debit","credit","asOfDate"],
    };
    if(!type||!headers[type])throw new ApiError(400,"INVALID_IMPORT_TYPE");
    const csv=headers[type].join(",")+ "\n";
    return new Response(csv,{headers:{
      "Content-Type":"text/csv;charset=utf-8",
      "Content-Disposition":`attachment; filename="${type.toLowerCase()}-template.csv"`,
      "Cache-Control":"no-store",
    }});
  }catch(error){return apiError(error);}
}
import { connection } from "next/server";
