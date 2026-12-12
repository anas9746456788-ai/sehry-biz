import type { jsPDF } from "jspdf";
import { printTimestamp } from "@/lib/print";

export async function capturePayrollSlip(element: HTMLElement, language: "en" | "ar"): Promise<HTMLCanvasElement> {
  const html2canvas = (await import("html2canvas")).default;
  await document.fonts.ready;
  const { width, minHeight, padding } = element.style;
  element.style.width = "210mm";
  element.style.minHeight = "297mm";
  element.style.padding = "12mm";
  try {
    return await html2canvas(element, {
      backgroundColor: "#ffffff", scale: 2, useCORS: true,
      windowWidth: Math.max(document.documentElement.clientWidth, element.offsetWidth),
      onclone: (doc) => {
        const style = doc.createElement("style");
        style.textContent = `* { color: #0b1f3a !important; background-color: #ffffff !important;
          border-color: #e2e8f0 !important; outline-color: #0b1f3a !important; text-decoration-color: #0b1f3a !important;
          box-shadow: none !important; text-shadow: none !important; }
          .print-layout__company-header { border-bottom-color: #c89b3c !important; }`;
        doc.head.appendChild(style);
        doc.querySelectorAll("[data-print-timestamp]").forEach((item) => { item.textContent = printTimestamp(language); });
      },
    });
  } finally {
    element.style.width = width;
    element.style.minHeight = minHeight;
    element.style.padding = padding;
  }
}

export function addPayrollPdfPage(pdf: jsPDF, canvas: HTMLCanvasElement, first: boolean): void {
  if (!first) pdf.addPage("a4", "portrait");
  const width = pdf.internal.pageSize.getWidth(), height = pdf.internal.pageSize.getHeight();
  const scale = Math.min(width / canvas.width, height / canvas.height);
  pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", (width - canvas.width * scale) / 2, 0,
    canvas.width * scale, canvas.height * scale);
  canvas.width = 0;
  canvas.height = 0;
}

export function downloadPayrollBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
