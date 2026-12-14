import { Prisma } from "@prisma/client";
import { AuthError } from "@/lib/auth";

export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (origin) {
    const host = request.headers.get("host");
    const protocol = request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol.replace(":", "");
    if (!host || !["http", "https"].includes(protocol) || origin !== `${protocol}://${host}`) {
      throw new ApiError(403, "INVALID_ORIGIN");
    }
  }
}

export async function readJson(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "INVALID_CONTENT_TYPE");
  }
  try {
    return await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new ApiError(400, "INVALID_JSON");
    throw error;
  }
}

export function apiError(error: unknown): Response {
  if (error instanceof AuthError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof ApiError) {
    const bilingual: Record<string,{en:string;ar:string}> = {
      PERIOD_LOCKED:{en:"This fiscal period is locked. The transaction cannot be saved.",ar:"هذه الفترة المالية مقفلة. لا يمكن حفظ العملية."},
      PERIOD_NOT_READY:{en:"Complete the period readiness checklist before locking.",ar:"أكمل قائمة جاهزية الفترة قبل القفل."},
      RECON_NOT_ZERO:{en:"The reconciliation difference must be zero before finalizing.",ar:"يجب أن يكون فرق التسوية صفراً قبل الاعتماد."},
      REOPEN_REASON_REQUIRED:{en:"A reopen reason is required.",ar:"سبب إعادة الفتح مطلوب."},
    };
    const message=bilingual[error.code];
    return Response.json({ error:error.code, ...(message?{messageEn:message.en,messageAr:message.ar}: {}) }, {status:error.status});
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return Response.json({ error: "DUPLICATE_USERNAME" }, { status: 409 });
    if (error.code === "P2025") return Response.json({ error: "NOT_FOUND" }, { status: 404 });
    if (error.code === "P2034") return Response.json({ error: "CONCURRENT_UPDATE" }, { status: 409 });
    if (error.code === "P2010" && (error.meta?.code === "40001" || error.meta?.code === "40P01")) {
      return Response.json({ error: "CONCURRENT_UPDATE" }, { status: 409 });
    }
  }
  console.error("API request failed:", error);
  return Response.json({ error: "SERVER_ERROR" }, { status: 500 });
}
