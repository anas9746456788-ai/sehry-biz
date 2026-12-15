import { ApiError } from "@/lib/api";
import { scopedCompanyId, type SessionUser } from "@/lib/auth";

export const UPLOAD_URL_PREFIX = "/api/uploads/";

/** Folders whose files are stored under a `c-<companyId>` subfolder bound to the owning company. */
export const COMPANY_SCOPED_FOLDERS = ["party-payments", "credit-invoices"] as const;
export type CompanyScopedFolder = (typeof COMPANY_SCOPED_FOLDERS)[number];

/** Every folder the download route is allowed to serve; anything else fails closed. */
export const DOWNLOADABLE_FOLDERS = [
  "company-logos", "deposits", "employees", "expenses", "bills", "sales", "settlements", "shops", "vehicles",
  // Legacy unscoped A/P and A/R uploads that may already be referenced by records.
  "party",
  ...COMPANY_SCOPED_FOLDERS,
] as const;
export type DownloadableFolder = (typeof DOWNLOADABLE_FOLDERS)[number];

export const PDF_FOLDERS: readonly string[] = ["vehicles", "sales", "bills", "expenses"];
const FILENAME = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(webp|pdf)$/;
const COMPANY_SEGMENT = /^c-([1-9]\d{0,18})$/;

export function isCompanyScopedFolder(folder: string): folder is CompanyScopedFolder {
  return (COMPANY_SCOPED_FOLDERS as readonly string[]).includes(folder);
}

/** Storage subfolder for a company-scoped upload, e.g. `party-payments/c-7`. */
export function companyScopedFolder(folder: CompanyScopedFolder, companyId: bigint): string {
  if (companyId <= BigInt(0)) throw new ApiError(400, "INVALID_COMPANY");
  return `${folder}/c-${companyId}`;
}

/** Validates storage segments; company-scoped folders require `<folder>/c-<id>/<uuid>.webp`. */
export function isValidUploadSegments(segments: readonly string[]): boolean {
  const filename = segments[segments.length - 1] ?? "";
  if (!/^[a-z0-9-]+$/.test(segments[0] ?? "") || !FILENAME.test(filename)) return false;
  if (filename.endsWith(".pdf") && !PDF_FOLDERS.includes(segments[0])) return false;
  if (isCompanyScopedFolder(segments[0])) return segments.length === 3 && COMPANY_SEGMENT.test(segments[1]);
  return segments.length === 2;
}

export type DownloadTarget = { folder: DownloadableFolder; companyId: bigint | null; url: string };

/** Parses a download request path against the allowlist; null means the request must be denied. */
export function parseDownloadPath(segments: readonly string[]): DownloadTarget | null {
  if (!(DOWNLOADABLE_FOLDERS as readonly string[]).includes(segments[0] ?? "") || !isValidUploadSegments(segments)) return null;
  const folder = segments[0] as DownloadableFolder;
  const companyId = isCompanyScopedFolder(folder) ? BigInt(COMPANY_SEGMENT.exec(segments[1])![1]) : null;
  return { folder, companyId, url: `${UPLOAD_URL_PREFIX}${segments.join("/")}` };
}

/** Rejects company-scoped downloads outside the caller's company scope before any record lookup. */
export function assertDownloadCompanyScope(user: SessionUser, target: DownloadTarget): void {
  if (target.companyId === null) return;
  if (user.role === "SHOP_MANAGER") throw new ApiError(403, "ACCESS_DENIED");
  const scoped = scopedCompanyId(user);
  if (scoped !== null && scoped !== target.companyId) throw new ApiError(403, "ACCESS_DENIED");
}

/**
 * Validates an attachment URL supplied on create/update of a party payment or credit invoice.
 * New values must be server-generated uploads in `folder` for exactly `companyId`. An existing
 * record may keep its own unchanged (possibly legacy) value, but no other legacy path is accepted.
 */
export function validateAttachmentUrl(
  value: unknown, folder: CompanyScopedFolder, companyId: bigint, existing: string | null = null,
): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new ApiError(400, "INVALID_ATTACHMENT");
  if (existing !== null && value === existing) return value;
  if (!value.startsWith(UPLOAD_URL_PREFIX)) throw new ApiError(400, "INVALID_ATTACHMENT");
  const target = parseDownloadPath(value.slice(UPLOAD_URL_PREFIX.length).split("/"));
  if (!target || target.folder !== folder) throw new ApiError(400, "INVALID_ATTACHMENT");
  if (target.companyId !== companyId) throw new ApiError(403, "ACCESS_DENIED");
  return value;
}
