import { CARD_HEIGHT_MM, CARD_HEIGHT_PX, CARD_WIDTH_MM, CARD_WIDTH_PX, cardSheetPosition, CARDS_PER_SHEET } from "@/lib/employee-cards";
import { downloadPayrollBlob } from "@/lib/payroll-pdf";

export async function validateEmployeeCards(elements: HTMLElement[]): Promise<void> {
  if (!elements.length) throw new Error("No cards to export");
  await document.fonts.ready;
  for (const element of elements) {
    for (const image of element.querySelectorAll("img")) {
      await image.decode();
      if (!image.naturalWidth) throw new Error("Card image could not be loaded");
    }
}

export async function downloadEmployeeCards(elements: HTMLElement[], mode: "PVC" | "A4"): Promise<void> {
    await validateEmployeeCards(elements);
    for (const text of element.querySelectorAll<HTMLElement>("[data-card-text]")) {
      if (text.scrollHeight > text.clientHeight + 1 || text.scrollWidth > text.clientWidth + 1) {
        throw new Error("CARD_TEXT_OVERFLOW");
      }
    }
  }
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);
  const pdf = new jsPDF({ unit: "mm", format: mode === "PVC" ? [CARD_WIDTH_MM, CARD_HEIGHT_MM] : "a4", orientation: "portrait", compress: true });
  for (const [index, element] of elements.entries()) {
    const canvas = await html2canvas(element, {
      backgroundColor: "#ffffff", scale: 300 / 96, useCORS: true,
      windowWidth: Math.max(document.documentElement.clientWidth, 1100),
      onclone: (doc) => {
        const style = doc.createElement("style");
        style.textContent = `* { color: #0b1f3a !important; background-color: #ffffff !important;
          border-color: #cbd5e1 !important; outline-color: #0b1f3a !important;
          text-decoration-color: #0b1f3a !important; box-shadow: none !important; text-shadow: none !important; }
          [data-card-divider] { border-color: #c89b3c !important; }`;
        doc.head.appendChild(style);
      },
    });
    const exact = document.createElement("canvas");
    exact.width = CARD_WIDTH_PX; exact.height = CARD_HEIGHT_PX;
    const context = exact.getContext("2d");
    if (!context) throw new Error("Could not render card");
    context.drawImage(canvas, 0, 0, exact.width, exact.height);
    if (mode === "PVC") {
      if (index) pdf.addPage([CARD_WIDTH_MM, CARD_HEIGHT_MM], "portrait");
      pdf.addImage(exact, "PNG", 0, 0, CARD_WIDTH_MM, CARD_HEIGHT_MM);
    } else {
      if (index > 0 && index % CARDS_PER_SHEET === 0) pdf.addPage("a4", "portrait");
      const { x, y } = cardSheetPosition(index % CARDS_PER_SHEET);
      pdf.addImage(exact, "PNG", x, y, CARD_WIDTH_MM, CARD_HEIGHT_MM);
    }
    canvas.width = 0; canvas.height = 0; exact.width = 0; exact.height = 0;
  }
  downloadPayrollBlob(pdf.output("blob"), mode === "PVC" ? "employee-id-cards-pvc.pdf" : "employee-id-cards-a4.pdf");
}
