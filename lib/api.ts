import { Prisma } from "@prisma/client";
import { AuthError } from "@/lib/auth";

export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

function parseForwardedHeader(value: string | null): { host: string | null; proto: string | null } {
  if (!value) return { host: null, proto: null };
  let host: string | null = null;
  let proto: string | null = null;
  for (const parameter of value.split(";")) {
    const match = /^\s*(host|proto)\s*=\s*("?[^"]+"?)\s*$/i.exec(parameter);
    if (!match) continue;
    const cleaned = match[2].replace(/^"|"$/g, "").trim();
    if (match[1].toLowerCase() === "host") host = cleaned;
    if (match[1].toLowerCase() === "proto") proto = cleaned.toLowerCase();
  }
  return { host, proto };
}

function normalizedOrigin(value: string): URL | null {
  if (!/^https?:\/\/[^/?#\\\s,@]+\/?$/i.test(value)) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isLoopbackAuthority(host: string): boolean {
  return host === "localhost" || host.startsWith("localhost:") ||
    host === "127.0.0.1" || host.startsWith("127.0.0.1:") ||
    host === "[::1]" || host.startsWith("[::1]:");
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (origin === null) return;
  const originUrl = normalizedOrigin(origin);
  if (!originUrl) rejectOrigin(request, origin, "invalid_origin_format");

  const forwardedHost = request.headers.get("x-forwarded-host");
  if (forwardedHost?.includes(",")) rejectOrigin(request, origin, "ambiguous_forwarded_host");

  const configured = [process.env.APP_ORIGIN, ...(process.env.APP_ALLOWED_ORIGINS ?? "").split(",")]
    .map((value) => value?.trim()).filter(Boolean);
  if (configured.length) {
    const allowed = configured.map((value) => {
      const url = value && normalizedOrigin(value);
      if (!url) throw new Error("APP_ORIGIN and APP_ALLOWED_ORIGINS must contain HTTP(S) origins");
      return url.origin;
    });
    if (allowed.includes(originUrl.origin)) return;
    rejectOrigin(request, origin, "origin_not_configured");
  }

  const requestUrl = new URL(request.url);
  if (process.env.NODE_ENV === "production") {
    const host = request.headers.get("host");
    if (!isLoopbackAuthority(originUrl.host) && host &&
        normalizedOrigin(`${requestUrl.protocol}//${host}`)?.origin === originUrl.origin) return;
    rejectOrigin(request, origin, "origin_mismatch");
  }

  const originalHost = request.headers.get("x-original-host");
  const forwardedHeader = request.headers.get("forwarded");
  if (originalHost?.includes(",") || forwardedHeader?.includes(",")) rejectOrigin(request, origin, "ambiguous_forwarded_host");
  const forwarded = parseForwardedHeader(forwardedHeader);
  const proxyHost = forwardedHost ?? originalHost ?? forwarded.host;
  const host = proxyHost ?? request.headers.get("host");
  const proxyProto = (request.headers.get("x-forwarded-proto") ?? forwarded.proto)?.toLowerCase();
  if (proxyProto && proxyProto !== "http" && proxyProto !== "https") rejectOrigin(request, origin, "invalid_forwarded_proto");
  const authority = host && normalizedOrigin(`${originUrl.protocol}//${host}`);
  if (!authority) rejectOrigin(request, origin, "invalid_authority");

  if (proxyHost && isLoopbackAuthority(originUrl.host) && !isLoopbackAuthority(authority.host) && proxyProto !== "http") return;
  const effectiveProto = proxyProto ? `${proxyProto}:` : requestUrl.protocol;
  if (authority.origin === originUrl.origin &&
      (originUrl.protocol === effectiveProto || (proxyHost && originUrl.protocol === "https:"))) return;

  rejectOrigin(request, origin, "origin_mismatch");
}

function rejectOrigin(request: Request, origin: string, reason: string): never {
  if (process.env.NODE_ENV !== "production") {
    console.warn(`origin rejected ${JSON.stringify({
      origin,
      host: request.headers.get("host"),
      xForwardedHost: request.headers.get("x-forwarded-host"),
      xOriginalHost: request.headers.get("x-original-host"),
      xForwardedProto: request.headers.get("x-forwarded-proto"),
      reason,
    })}`);
  }
  throw new ApiError(403, "INVALID_ORIGIN");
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
      INVALID_PENDING_ALLOCATIONS:{en:"Payment allocations are missing or invalid. Review the payment before approving.",ar:"توزيعات الدفعة مفقودة أو غير صالحة. يرجى مراجعة الدفعة قبل الاعتماد."},
      SALARY_REQUIRED:{en:"Salary is required. Enter a valid Basic Salary greater than 0 before approving this employee.",ar:"الراتب الأساسي مطلوب. يرجى إدخال راتب أساسي صحيح أكبر من صفر قبل اعتماد الموظف."},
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
