export type ExcelCell = string | number | boolean | Date | null;

export type ExcelColumn = {
  header: string;
  key: string;
  width?: number;
};

export type ExcelExportOptions = {
  columns: readonly ExcelColumn[];
  fileName: string;
  rows: readonly Record<string, ExcelCell>[];
  sheetName: string;
};

export function exportToPdf(options?: { target: Element; onClose?: () => void }): void {
  if (typeof window === "undefined") {
    throw new Error("PDF export is available only in the browser.");
  }

  if (!document.querySelector("[data-print-layout]")) {
    throw new Error("PDF export requires a PrintLayout on the page.");
  }

  const event = options ? new CustomEvent("shehry:print-options", { cancelable: true, detail: options })
    : new Event("shehry:print-options", { cancelable: true });
  if (window.dispatchEvent(event)) {
    throw new Error("Print options are unavailable.");
  }
}

export async function exportToXlsx({
  columns,
  fileName,
  rows,
  sheetName,
}: ExcelExportOptions): Promise<void> {
  if (typeof window === "undefined") {
    throw new Error("Excel export is available only in the browser.");
  }

  if (columns.length === 0 || columns.some(({ header, key }) => !header || !key)) {
    throw new Error("Excel export requires columns with headers and keys.");
  }

  const keys = columns.map(({ key }) => key);
  if (new Set(keys).size !== keys.length) {
    throw new Error("Excel export column keys must be unique.");
  }

  if (
    !sheetName ||
    sheetName.length > 31 ||
    /[\\/*?:\[\]]/.test(sheetName)
  ) {
    throw new Error("Excel worksheet names must be 1–31 characters without []:*?/\\.");
  }

  const safeFileName = fileName
    .replace(/\.xlsx$/i, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .trim();

  if (!safeFileName) {
    throw new Error("Excel export requires a valid file name.");
  }

  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Shehry_Biz";

  const worksheet = workbook.addWorksheet(sheetName);
  worksheet.columns = columns.map(({ header, key, width }) => ({
    header,
    key,
    width,
  }));
  worksheet.addRows([...rows]);
  worksheet.getRow(1).font = { bold: true };
  worksheet.views = [{ state: "frozen", ySplit: 1 }];

  const workbookData = await workbook.xlsx.writeBuffer();
  const file = new Blob([new Uint8Array(workbookData)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeFileName}.xlsx`;
  document.body.append(link);

  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
