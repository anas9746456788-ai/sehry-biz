import { Prisma } from "@prisma/client";
import { AuthError } from "@/lib/auth";

export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

function firstHeaderValue(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",", 1)[0]?.trim();
  return first || null;
}

function parseForwardedHeader(value: string | null): { host: string | null; proto: string | null } {
  if (!value) return { host: null, proto: null };
  const firstElement = value.split(",", 1)[0]?.trim() ?? "";
  let host: string | null = null;
  let proto: string | null = null;
  for (const parameter of firstElement.split(";")) {
    const match = /^\s*(host|proto)\s*=\s*("?[^"]+"?)\s*$/i.exec(parameter);
    if (!match) continue;
    const cleaned = match[2].replace(/^"|"$/g, "").trim();
    if (match[1].toLowerCase() === "host") host = cleaned;
    if (match[1].toLowerCase() === "proto") proto = cleaned.toLowerCase();
  }
  return { host, proto };
}

function normalizedOrigin(value: string): { protocol: "http:" | "https:"; host: string } | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    let host = url.hostname.toLowerCase();
    if (host.includes(":")) host = `[${host}]`;
    const port = url.port;
    if (port && !(url.protocol === "https:" && port === "443") && !(url.protocol === "http:" && port === "80")) {
      host += `:${port}`;
    }
    return { protocol: url.protocol, host };
  } catch {
    return null;
  }
}

function isLoopbackAuthority(host: string): boolean {
  return host === "localhost" || host.startsWith("localhost:") ||
    host === "127.0.0.1" || host.startsWith("127.0.0.1:") ||
    host === "[::1]" || host.startsWith("[::1]:");
}

function normalizedAuthority(value: string | null): { protocol: string | null; host: string } | null {
  if (!value) return null;
  let authority = value.trim().replace(/^"|"$/g, "");
  let protocol: string | null = null;
  if (/^https?:\/\//i.test(authority)) {
    const url = normalizedOrigin(authority);
    if (!url) return null;
    protocol = url.protocol;
    authority = url.host;
  }
  if (!authority) return null;

  let host = authority.toLowerCase();
  host = host.replace(/:\s*$/, "");
  if (/^https?:\/\//i.test(authority)) {
    // normalizedOrigin has already stripped default ports.
  } else {
    try {
      const url = new URL(`http://${authority}`);
      host = url.hostname.toLowerCase();
      if (host.includes(":")) host = `[${host}]`;
      const port = url.port;
      if (port && port !== "80" && port !== "443") host += `:${port}`;
    } catch {
      return null;
    }
  }
  return { protocol, host };
}

export function assertSameOrigin(request: Request): void {
  const origin = firstHeaderValue(request.headers.get("origin"));
  if (!origin) return;

  const originUrl = normalizedOrigin(origin);
  if (!originUrl) {
    rejectOrigin(request, origin, "invalid_origin_format");
    return;
  }

  const forwardedHost = firstHeaderValue(request.headers.get("x-forwarded-host"));
  const originalHost = firstHeaderValue(request.headers.get("x-original-host"));
  const forwarded = parseForwardedHeader(request.headers.get("forwarded"));
  const forwardedProto = firstHeaderValue(request.headers.get("x-forwarded-proto"))?.toLowerCase() ?? forwarded.proto?.toLowerCase() ?? null;
  const requestProto = new URL(request.url).protocol.replace(":", "");

  const candidates = [forwardedHost, originalHost, forwarded.host, request.headers.get("host")]
    .map(normalizedAuthority)
    .filter((value): value is { protocol: string | null; host: string } => value !== null);

  const externalForwardedCandidates = [forwardedHost, originalHost, forwarded.host]
    .map(normalizedAuthority)
    .filter((value): value is { protocol: string | null; host: string } => value !== null)
    .filter((candidate) => !isLoopbackAuthority(candidate.host));

  if (isLoopbackAuthority(originUrl.host) &&
      (forwardedProto === "https" || forwardedProto === null) &&
      externalForwardedCandidates.length > 0) {
    return;
  }

  const hostMatches = candidates.some((candidate) => candidate.host === originUrl.host);
  if (!hostMatches) {
    rejectOrigin(request, origin, "host_mismatch");
    return;
  }

  if (originUrl.protocol === "https:") {
    if (forwardedProto === "http" || forwardedProto === "https" || forwardedProto === null) return;
    rejectOrigin(request, origin, "invalid_forwarded_proto");
    return;
  }

  const effectiveProto = forwardedProto === "http" || forwardedProto === "https" ? forwardedProto : requestProto;
  if (originUrl.protocol === "http:" && effectiveProto === "http") return;

  rejectOrigin(request, origin, "proto_mismatch");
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
