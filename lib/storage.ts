import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { ApiError } from "@/lib/api";
import { companyScopedFolder, isValidUploadSegments } from "@/lib/upload-paths";

const root = path.join(process.cwd(), "storage", "uploads");
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_MULTIPART_BYTES = MAX_IMAGE_BYTES + 128 * 1024;
const mimeFormats: Record<string, string> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
};

function safePath(segments: string[]): string {
  if (!isValidUploadSegments(segments)) throw new ApiError(400, "INVALID_UPLOAD_PATH");
  return path.join(root, ...segments);
}

async function saveDocument(file: File, folder: "vehicles" | "sales" | "bills" | "expenses"): Promise<string> {
  if (file.type !== "application/pdf") return saveImage(file, folder, 250 * 1024);
  if (!file.size || file.size > MAX_IMAGE_BYTES) throw new ApiError(413, "FILE_TOO_LARGE");
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-")) || !bytes.subarray(-1024).includes(Buffer.from("%%EOF"))) {
    throw new ApiError(415, "INVALID_PDF");
  }
  const filename = `${randomUUID()}.pdf`, location = safePath([folder, filename]);
  await mkdir(path.dirname(location), { recursive: true });
  const [realRoot, realDirectory] = await Promise.all([realpath(root), realpath(path.dirname(location))]);
  assertInsideRoot(realRoot, realDirectory);
  await writeFile(path.join(realDirectory, filename), bytes, { flag: "wx" });
  return `/api/uploads/${folder}/${filename}`;
}

export async function saveVehicleDocument(file: File): Promise<string> {
  return saveDocument(file, "vehicles");
}

export async function saveSalesDocument(file: File): Promise<string> {
  return saveDocument(file, "sales");
}

export async function saveBillDocument(file: File): Promise<string> {
  return saveDocument(file, "bills");
}

export async function saveExpenseDocument(file: File): Promise<string> {
  return saveDocument(file, "expenses");
}

/** A/P receipt stored under `party-payments/c-<companyId>/`. */
export async function savePartyPaymentReceipt(file: File, companyId: bigint): Promise<string> {
  return saveImage(file, companyScopedFolder("party-payments", companyId), 250 * 1024);
}

/** A/R attachment stored under `credit-invoices/c-<companyId>/`. */
export async function saveCreditInvoiceAttachment(file: File, companyId: bigint): Promise<string> {
  return saveImage(file, companyScopedFolder("credit-invoices", companyId), 250 * 1024);
}

function assertInsideRoot(realRoot: string, target: string): void {
  const relative = path.relative(realRoot, target);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new ApiError(400, "INVALID_UPLOAD_PATH");
  }
}

export async function readUploadForm(request: Request): Promise<FormData> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) throw new ApiError(415, "INVALID_CONTENT_TYPE");
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > MAX_MULTIPART_BYTES)) {
    throw new ApiError(413, "FILE_TOO_LARGE");
  }
  if (!request.body) throw new ApiError(400, "INVALID_UPLOAD");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_MULTIPART_BYTES) {
      await reader.cancel();
      throw new ApiError(413, "FILE_TOO_LARGE");
    }
    chunks.push(value);
  }
  try {
    return await new Request("http://localhost", {
      method: "POST",
      headers: { "content-type": contentType },
      body: Buffer.concat(chunks),
    }).formData();
  } catch (error) {
    if (error instanceof TypeError) throw new ApiError(400, "INVALID_UPLOAD");
    throw error;
  }
}

export async function saveImage(file: File, folder: string, maxOutputBytes?: number): Promise<string> {
  const expectedFormat = mimeFormats[file.type];
  if (!expectedFormat) throw new ApiError(415, "INVALID_IMAGE_TYPE");
  if (file.size === 0 || file.size > MAX_IMAGE_BYTES) throw new ApiError(413, "FILE_TOO_LARGE");
  const bytes = Buffer.from(await file.arrayBuffer());
  let output: Buffer;
  try {
    const image = sharp(bytes, { limitInputPixels: 16000000, animated: false });
    const metadata = await image.metadata();
    if (metadata.format !== expectedFormat || (metadata.pages ?? 1) > 1) {
      throw new ApiError(415, "INVALID_IMAGE_TYPE");
    }
    const resized = (size: number, quality: number) => {
      const rotated = image.clone().rotate();
      return (folder === "employees" ? rotated : rotated.resize({
        width: size, height: size, fit: "inside", withoutEnlargement: true,
      })).webp({ quality }).toBuffer();
    };
    output = await resized(800, 82);
    if (maxOutputBytes && output.length > maxOutputBytes) {
      const attempts = folder === "employees"
        ? [[800, 68], [800, 54], [800, 40], [800, 30], [800, 20], [800, 10]]
        : [[800, 68], [800, 54], [800, 40], [600, 40], [450, 35]];
      for (const [size, quality] of attempts) {
        output = await resized(size, quality);
        if (output.length <= maxOutputBytes) break;
      }
      if (output.length > maxOutputBytes) throw new ApiError(413, "FILE_TOO_LARGE");
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof Error) {
      console.warn("Image validation failed:", error.message);
      throw new ApiError(400, "INVALID_IMAGE");
    }
    throw error;
  }
  const filename = `${randomUUID()}.webp`;
  const location = safePath([...folder.split("/"), filename]);
  await mkdir(path.dirname(location), { recursive: true });
  const realRoot = await realpath(root);
  const realDirectory = await realpath(path.dirname(location));
  assertInsideRoot(realRoot, realDirectory);
  await writeFile(path.join(realDirectory, filename), output, { flag: "wx" });
  return `/api/uploads/${folder}/${filename}`;
}

export async function readImage(segments: string[]): Promise<Buffer> {
  const location = safePath(segments);
  const [realRoot, realFile] = await Promise.all([realpath(root), realpath(location)]);
  assertInsideRoot(realRoot, realFile);
  return readFile(realFile);
}

export async function removeImage(url: string): Promise<void> {
  const prefix = "/api/uploads/";
  if (!url.startsWith(prefix)) throw new ApiError(400, "INVALID_UPLOAD_PATH");
  const location = safePath(url.slice(prefix.length).split("/"));
  const [realRoot, realFile] = await Promise.all([realpath(root), realpath(location)]);
  assertInsideRoot(realRoot, realFile);
  await unlink(location);
}
