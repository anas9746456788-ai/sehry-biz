import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, readJson } from "@/lib/api";
import { assertCompanyAccess, parseId, requireFinanceAccess } from "@/lib/auth";
import { parseCsvStatement } from "@/lib/bank-reconciliation";
import { prisma } from "@/lib/prisma";
import { jsonResponse } from "@/lib/serialize";
import { assertPeriodOpen } from "@/lib/fiscal-period";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireFinanceAccess();
    const id = parseId((await context.params).id);
    if (!id) throw new ApiError(404, "NOT_FOUND");
    const contentType = request.headers.get("content-type") ?? "";
    let rows: { txnDate:Date; description:string; referenceNo:string|null; debitAmount:Prisma.Decimal; creditAmount:Prisma.Decimal }[] = [];
    if (contentType.startsWith("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) throw new ApiError(400, "INVALID_CSV");
      if (file.size > 2_000_000) throw new ApiError(413, "FILE_TOO_LARGE");
      if (file.name.toLowerCase().endsWith(".csv") || file.type === "text/csv") {
        rows = parseCsvStatement(await file.text());
      } else if (file.name.toLowerCase().endsWith(".xlsx")) {
        const ExcelJS = (await import("exceljs")).default;
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(await file.arrayBuffer());
        const sheet = workbook.worksheets[0];
        if (!sheet || sheet.rowCount < 2 || sheet.rowCount > 10001) throw new ApiError(400, "INVALID_CSV");
        const csvRows: string[] = [];
        sheet.eachRow((row) => {
          const values = row.values as unknown[];
          const cells = values.slice(1).map((value) => typeof value === "string" || typeof value === "number" ? String(value).replace(/"/g,'""') : "");
          csvRows.push(cells.map((value) => `"${value}"`).join(","));
        });
        rows = parseCsvStatement(csvRows.join("\n"));
      } else {
        throw new ApiError(400, "INVALID_CSV");
      }
    } else {
      const body = await readJson(request);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "INVALID_INPUT");
      const b = body as Record<string, unknown>;
      if (!Array.isArray(b.lines) || b.lines.length > 10000) throw new ApiError(400, "INVALID_INPUT");
      rows = (b.lines as unknown[]).map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) throw new ApiError(400, "INVALID_INPUT");
        const row = item as Record<string, unknown>;
        if (typeof row.txnDate !== "string" || typeof row.description !== "string") throw new ApiError(400, "INVALID_INPUT");
        const txnDate = new Date(`${row.txnDate}T00:00:00.000Z`);
        if (!Number.isFinite(txnDate.getTime())) throw new ApiError(400, "INVALID_DATE");
        const debit = new Prisma.Decimal(typeof row.debitAmount === "string" || typeof row.debitAmount === "number" ? row.debitAmount : "0");
        const credit = new Prisma.Decimal(typeof row.creditAmount === "string" || typeof row.creditAmount === "number" ? row.creditAmount : "0");
        if (debit.isNegative() || credit.isNegative() || (!debit.isZero() && !credit.isZero())) throw new ApiError(400, "INVALID_AMOUNT");
        return { txnDate, description: row.description.slice(0,500), referenceNo: typeof row.referenceNo==="string"?row.referenceNo.slice(0,100)||null:null,
          debitAmount:debit, creditAmount:credit };
      });
    }
    const recon = await prisma.$transaction(async (tx) => {
      const source = await tx.bankReconciliation.findUnique({ where: { id }, select: { id:true, companyId:true, status:true, statementFromDate:true, statementToDate:true } });
      if (!source) throw new ApiError(404, "NOT_FOUND");
      assertCompanyAccess(user, source.companyId);
      await assertPeriodOpen(tx, source.companyId, source.statementToDate);
      if (source.status !== "DRAFT") throw new ApiError(409, "RECON_LOCKED");
      for (const row of rows) {
        if (row.txnDate < source.statementFromDate || row.txnDate > source.statementToDate) throw new ApiError(400, "LINE_DATE_OUTSIDE");
      }
      await tx.bankStatementLine.createMany({ data: rows.map((row) => ({
        reconciliationId:id, txnDate:row.txnDate, description:row.description, referenceNo:row.referenceNo,
        debitAmount:row.debitAmount, creditAmount:row.creditAmount, matchStatus:"UNMATCHED",
      })) });
      await tx.auditLog.create({ data: { userId:BigInt(user.id), tableName:"bank_statement_lines", recordId:id,
        action:"BANK_LINE_IMPORT", newValuesJson:{ lineCount:rows.length } } });
      return tx.bankReconciliation.findUniqueOrThrow({ where:{ id }, include:{ lines:{ orderBy:[{txnDate:"asc"},{id:"asc"}] } } });
    });
    return jsonResponse(recon, { status:201 });
  } catch (error) { return apiError(error); }
}
