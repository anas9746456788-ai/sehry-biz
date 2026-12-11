# Shehry_Biz

A bilingual English/Arabic retail and operations ERP built with Next.js, TypeScript, PostgreSQL, and Prisma.

## Development

```bash
npm run dev
```

Run the TypeScript-aware lint checks with:

```bash
npm run lint
```

## Shared foundations

- `lib/prisma.ts` exports the development-safe Prisma client singleton.
- `lib/serialize.ts` provides `serializeForJson` and `jsonResponse` for BigInt, Prisma Decimal, and Date values in API responses. Use `jsonResponse` for JSON route-handler responses.
- `components/app-shell.tsx` provides the English/Arabic language switch and updates document language and direction.
- The shared header provides a persisted Light/Dark switch. Reuse semantic CSS variables and Tailwind theme tokens from `app/globals.css` for both modes.
- `components/print-layout.tsx` provides a company-branded A4 or 80 mm thermal print layout. Pass the company names, VAT TRN, CR number, and optional logo.
- `lib/exports.ts` provides `exportToPdf` (opens the browser print dialog for PDF output) and `exportToXlsx` (downloads a formatted workbook).

Do not overwrite `prisma/schema.prisma`, upgrade Prisma, or rerun `create-next-app`.
