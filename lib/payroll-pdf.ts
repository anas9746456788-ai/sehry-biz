import type { jsPDF } from "jspdf";
import { A4_PRINT_MARGIN_MM, a4Dimensions, printTimestamp } from "@/lib/print";

const captureScale = 2;
type PageBlock = { top: number; bottom: number };
type PayrollCapture = { canvas: HTMLCanvasElement; blocks: PageBlock[] };

export function* payrollPageSlices(height: number, pageHeight: number, blocks: readonly PageBlock[]) {
  for (let top = 0; top < height;) {
    let bottom = Math.min(height, top + pageHeight);
    for (const block of blocks) {
      if (block.top > top && block.top < bottom && block.bottom > bottom) bottom = block.top;
    }
    yield { top, height: bottom - top };
    top = bottom;
  }
}

export async function capturePayrollSlip(element: HTMLElement, language: "en" | "ar"): Promise<PayrollCapture> {
  const html2canvas = (await import("html2canvas")).default;
  await document.fonts.ready;
  const { width, minHeight, padding } = element.style;
  element.style.width = `${a4Dimensions("portrait").width - 2 * A4_PRINT_MARGIN_MM}mm`;
  element.style.minHeight = "0";
  element.style.padding = "0";
  let blocks: PageBlock[] = [];
  try {
    const canvas = await html2canvas(element, {
      backgroundColor: "#ffffff", scale: captureScale, useCORS: true,
      windowWidth: Math.max(document.documentElement.clientWidth, element.offsetWidth),
      onclone: (doc, cloned) => {
        const style = doc.createElement("style");
        style.textContent = `* { color: #0f172a !important; background-color: #ffffff !important;
          border-color: #cbd5e1 !important; outline-color: #0f2544 !important; text-decoration-color: #0f172a !important;
          box-shadow: none !important; text-shadow: none !important; }
          .print-layout__company-header { border-bottom-color: #0f2544 !important; }
          th { background-color: #f1f5f9 !important; }
          tbody tr:nth-child(even) td { background-color: #fafafa !important; }`;
        doc.head.appendChild(style);
        cloned.querySelectorAll("[data-print-timestamp]").forEach((item) => { item.textContent = printTimestamp(language); });
        const origin = cloned.getBoundingClientRect().top;
        blocks = Array.from(cloned.querySelectorAll("thead, tbody tr, tfoot, .print-layout__company-header, .print-layout__title-strip, .print-signatures"), (item) => {
          const { top, bottom } = item.getBoundingClientRect();
          return { top: Math.floor((top - origin) * captureScale), bottom: Math.ceil((bottom - origin) * captureScale) };
        });
      },
    });
    return { canvas, blocks };
  } finally {
    element.style.width = width;
    element.style.minHeight = minHeight;
    element.style.padding = padding;
  }
}

export function addPayrollPdfPages(pdf: jsPDF, { canvas, blocks }: PayrollCapture, first: boolean): void {
  if (!canvas.width || !canvas.height) throw new Error("Payroll PDF capture is empty");
  const margin = A4_PRINT_MARGIN_MM;
  const width = pdf.internal.pageSize.getWidth() - 2 * margin;
  const scale = width / canvas.width;
  const pageHeight = Math.floor((pdf.internal.pageSize.getHeight() - 2 * margin) / scale);
  const slice = canvas.ownerDocument.createElement("canvas");
  try {
    if (canvas.height <= pageHeight) {
      if (!first) pdf.addPage("a4", "portrait");
      pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", margin, margin, width, canvas.height * scale);
      return;
    }
    slice.width = canvas.width;
    for (const page of payrollPageSlices(canvas.height, pageHeight, blocks)) {
      if (!first || page.top > 0) pdf.addPage("a4", "portrait");
      slice.height = page.height;
      const context = slice.getContext("2d");
      if (!context) throw new Error("Cannot render payroll PDF page");
      context.drawImage(canvas, 0, page.top, canvas.width, page.height, 0, 0, canvas.width, page.height);
      pdf.addImage(slice.toDataURL("image/jpeg", 0.92), "JPEG", margin, margin, width, page.height * scale);
    }
  } finally {
    slice.width = slice.height = canvas.width = canvas.height = 0;
  }
}

export function downloadPayrollBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
