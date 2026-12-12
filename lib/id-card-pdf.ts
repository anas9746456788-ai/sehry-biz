import {
  ID_CARD_HEIGHT_MM,
  ID_CARD_HEIGHT_PX,
  ID_CARD_WIDTH_MM,
  ID_CARD_WIDTH_PX,
  idCardSheetPosition,
  type IdCardMode,
} from "@/lib/id-cards";

async function validateCard(element: HTMLElement): Promise<void> {
  for (const image of element.querySelectorAll("img")) {
    try {
      await image.decode();
    } catch (error) {
      console.error("Could not load employee card artwork:", error);
      throw new Error("CARD_IMAGE_UNAVAILABLE");
    }
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("CARD_IMAGE_UNAVAILABLE");
  }
  for (const text of element.querySelectorAll<HTMLElement>("[data-card-text]")) {
    if (text.scrollHeight > text.clientHeight + 1 || text.scrollWidth > text.clientWidth + 1) {
      throw new Error("CARD_TEXT_OVERFLOW");
    }
  }
}

async function renderCard(element: HTMLElement): Promise<HTMLCanvasElement> {
  const html2canvas = (await import("html2canvas")).default;
  const rendered = await html2canvas(element, {
    backgroundColor: "#FFFFFF",
    scale: 300 / 96,
    useCORS: true,
    windowWidth: Math.max(document.documentElement.clientWidth, element.offsetWidth, 1200),
    onclone: (doc) => {
      const style = doc.createElement("style");
      style.textContent = `* { color: #0B1F3A !important; background-color: #FFFFFF !important;
        border-color: #CBD5E1 !important; box-shadow: none !important; text-shadow: none !important; }
        [data-id-card-divider] { border-color: #C89B3C !important; }`;
      doc.head.appendChild(style);
    },
  });
  const exact = document.createElement("canvas");
  exact.width = ID_CARD_WIDTH_PX;
  exact.height = ID_CARD_HEIGHT_PX;
  const context = exact.getContext("2d");
  if (!context) throw new Error("CARD_RENDER_FAILED");
  context.drawImage(rendered, 0, 0, exact.width, exact.height);
  rendered.width = 0;
  rendered.height = 0;
  return exact;
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export async function makeEmployeeCardsPdf(elements: HTMLElement[], mode: IdCardMode): Promise<void> {
  if (!elements.length) throw new Error("NO_EMPLOYEE_CARDS");
  await document.fonts.ready;
  for (const element of elements) {
    await validateCard(element);
    if (element.getBoundingClientRect().width <= 0) throw new Error("CARD_NOT_VISIBLE");
  }
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({
    unit: "mm",
    format: mode === "PVC" ? [ID_CARD_WIDTH_MM, ID_CARD_HEIGHT_MM] : "a4",
    orientation: "portrait",
    compress: true,
  });
  for (const [index, element] of elements.entries()) {
    const canvas = await renderCard(element);
    const image = canvas.toDataURL("image/jpeg", 0.96);
    if (mode === "PVC") {
      if (index) pdf.addPage([ID_CARD_WIDTH_MM, ID_CARD_HEIGHT_MM], "portrait");
      pdf.addImage(image, "JPEG", 0, 0, ID_CARD_WIDTH_MM, ID_CARD_HEIGHT_MM);
    } else {
      if (index && index % 8 === 0) pdf.addPage("a4", "portrait");
      const { x, y } = idCardSheetPosition(index % 8);
      pdf.addImage(image, "JPEG", x, y, ID_CARD_WIDTH_MM, ID_CARD_HEIGHT_MM);
    }
    canvas.width = 0;
    canvas.height = 0;
  }
  downloadBlob(pdf.output("blob"), mode === "PVC" ? "employee-id-cards-cr80.pdf" : "employee-id-cards-a4.pdf");
}
