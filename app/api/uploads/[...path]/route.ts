import { connection } from "next/server";
import { apiError, ApiError } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { readImage } from "@/lib/storage";

export async function GET(_request: Request, context: { params: Promise<{ path: string[] }> }) {
  await connection();
  try {
    await requireAuth();
    const parts = (await context.params).path;
    const image = await readImage(parts);
    return new Response(new Uint8Array(image), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return apiError(new ApiError(404, "NOT_FOUND"));
    }
    return apiError(error);
  }
}
