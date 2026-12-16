/**
 * Automated Visual Print Audit for Shehry_Biz
 *
 * Visits every printable screen against a live server populated with [SMOKE] data,
 * runs the real PrintOptionsDialog -> window.print() pipeline in both English (LTR)
 * and Arabic (RTL), captures full-page PNG + real A4 PDF under print-audit/,
 * inspects the print DOM for layout defects, and generates print-audit/index.html.
 *
 * Usage:
 *   node e2e/print-audit.mjs
 *
 * Env overrides:
 *   SMOKE_BASE_URL   (default: http://127.0.0.1:3001)
 *   SMOKE_ADMIN_USER (default: smokeadmin)
 *   SMOKE_ADMIN_PASS (default: SmokeTest#2026!Pass)
 */

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const BASE_URL = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:3001").replace(/\/+$/, "");
const ADMIN_USER = process.env.SMOKE_ADMIN_USER || "smokeadmin";
const ADMIN_PASS = process.env.SMOKE_ADMIN_PASS || "SmokeTest#2026!Pass";
const OUT_DIR = path.resolve(process.cwd(), "print-audit");

const DESKTOP_VIEWPORT = { width: 1440, height: 900 };
const PRINT_VIEWPORTS = {
  portrait: { width: 703, height: 1032 }, // A4 210mm - 24mm margins = 186mm @ 96dpi
  landscape: { width: 1032, height: 703 }, // A4 297mm - 24mm margins = 273mm @ 96dpi
  sheet: { width: 794, height: 1123 }, // Full A4 210mm x 297mm (0mm margin for labels & ID cards)
};

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function countPdfPages(pdfBuffer) {
  const text = pdfBuffer.toString("latin1");
  const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

async function fetchJson(page, apiPath) {
  const res = await page.request.get(`${BASE_URL}${apiPath}`);
  if (!res.ok()) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function login(page) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  await page.locator('input[name="username"], input[autocomplete="username"], input[type="text"]').first().fill(ADMIN_USER);
  await page.locator('input[name="password"], input[type="password"]').first().fill(ADMIN_PASS);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20000 }),
    page.locator('button[type="submit"]').first().click(),
  ]);
  await page.waitForLoadState("networkidle");
  await page.waitForSelector("header", { timeout: 15000 });
}

async function setLanguage(page, lang) {
  const targetDir = lang === "ar" ? "rtl" : "ltr";
  const already = await page.evaluate(
    ([expectedLang, expectedDir]) =>
      document.documentElement.lang === expectedLang && document.documentElement.dir === expectedDir,
    [lang, targetDir]
  );
  if (!already) {
    const btn = page
      .locator("header button")
      .filter({ hasText: lang === "ar" ? /^عربي$/ : /^EN$/ })
      .first();
    await btn.waitFor({ state: "visible", timeout: 15000 });
    await btn.click();
    await page.waitForFunction(
      ([expectedLang, expectedDir]) =>
        document.documentElement.lang === expectedLang && document.documentElement.dir === expectedDir,
      [lang, targetDir],
      { timeout: 15000 }
    );
  }
  // Wait for PrintLayout's setTimeout(0) timestamp and localized React updates to settle
  await page.waitForTimeout(300);
}

async function waitForPageReady(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page
    .waitForFunction(
      () => {
        const statuses = Array.from(document.querySelectorAll('[role="status"]'));
        return !statuses.some((el) => /loading|جارٍ التحميل/i.test(el.textContent || ""));
      },
      { timeout: 12000 }
    )
    .catch(() => {});
  await page.waitForTimeout(250);
}

async function openAndConfirmPrintStudio(page) {
  const dialog = page.locator('.print-studio[role="dialog"]');
  await dialog.waitFor({ state: "visible", timeout: 12000 });
  // Detect orientation & sheet type from the live Print Preview Studio
  const studioInfo = await page.evaluate(() => {
    const paper = document.querySelector(".print-studio__paper");
    const orientation = paper?.getAttribute("data-orientation") || "portrait";
    const hasLabelSheet = Boolean(document.querySelector(".print-studio [data-label-sheet]"));
    const hasIdCardSheet = Boolean(document.querySelector(".print-studio [data-id-card-sheet]"));
    const orientSelect = document.querySelector(".print-studio select");
    const selectedOrient = orientSelect instanceof HTMLSelectElement ? orientSelect.value : orientation;
    return {
      orientation: hasLabelSheet || hasIdCardSheet ? "portrait" : selectedOrient || orientation,
      format: hasLabelSheet ? "labels" : hasIdCardSheet ? "id-card-sheet" : "a4",
    };
  });

  const confirmBtn = dialog
    .locator("button")
    .filter({ hasText: /Print \/ Save PDF|طباعة \/ حفظ PDF/ })
    .first();
  await confirmBtn.click();
  await dialog.waitFor({ state: "hidden", timeout: 10000 });
  return studioInfo;
}

async function auditPrintDom(page, { lang, format, viewport, expectedHasLogo }) {
  return page.evaluate(
    ({ lang: currentLang, format: layoutFormat, viewport: vp, expectedHasLogo: hasLogo }) => {
      const defects = []; // severity: 'fail' | 'warn'
      const addDefect = (severity, code, message) => {
        if (!defects.some((d) => d.code === code && d.message === message)) {
          defects.push({ severity, code, message });
        }
      };

      const isVisible = (el) => {
        if (!(el instanceof Element)) return false;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0.5 && rect.height > 0.5;
      };

      const layouts = Array.from(document.querySelectorAll("[data-print-layout]")).filter(
        (el) => !el.closest(".print-studio") && !el.hasAttribute("data-print-excluded") && isVisible(el)
      );

      if (layouts.length === 0) {
        addDefect("fail", "missing_layout", "No visible [data-print-layout] rendered in print mode.");
        return {
          layoutCount: 0,
          timestamps: [],
          tableCount: 0,
          imageCount: 0,
          defects,
          metrics: { docScrollWidth: document.documentElement.scrollWidth, viewportWidth: vp.width },
        };
      }

      const isSheet = layoutFormat === "labels" || layoutFormat === "id-card-sheet";
      const allTimestamps = [];
      let totalTables = 0;
      let totalImages = 0;
      let maxOverflowPx = 0;

      // 1. Document-level A4 horizontal overflow
      const docOverflow = Math.round(document.documentElement.scrollWidth - vp.width);
      if (docOverflow > 4) {
        maxOverflowPx = Math.max(maxOverflowPx, docOverflow);
        addDefect(
          "fail",
          "a4_horizontal_overflow",
          `Document width (${document.documentElement.scrollWidth}px) exceeds A4 printable width (${vp.width}px) by +${docOverflow}px.`
        );
      }

      for (const layout of layouts) {
        const layoutRect = layout.getBoundingClientRect();
        const text = (layout.textContent || "").replace(/\s+/g, " ").trim();
        if (text.length < 15) {
          addDefect("fail", "empty_content", `Print layout has almost no text (${text.length} chars).`);
        }

        const layoutOverflow = Math.round(layout.scrollWidth - layout.clientWidth);
        if (layoutOverflow > 4) {
          maxOverflowPx = Math.max(maxOverflowPx, layoutOverflow);
          addDefect(
            "fail",
            "a4_horizontal_overflow",
            `Print layout scrollWidth (${layout.scrollWidth}px) exceeds clientWidth (${layout.clientWidth}px) by +${layoutOverflow}px.`
          );
        }

        // 2. Company Header & Logo checks (standard A4 documents only)
        if (!isSheet) {
          const headers = Array.from(layout.querySelectorAll(".print-layout__company-header")).filter(isVisible);
          if (headers.length === 0) {
            addDefect("fail", "missing_company_header", "Missing .print-layout__company-header letterhead on A4 document.");
          } else {
            const seenNames = new Map();
            for (const header of headers) {
              const nameText = (header.querySelector(".print-layout__company-en strong")?.textContent || header.textContent || "")
                .replace(/\s+/g, " ")
                .trim();
              seenNames.set(nameText, (seenNames.get(nameText) || 0) + 1);
              if (currentLang === "ar") {
                const enCol = header.querySelector(".print-layout__company-en");
                const arCol = header.querySelector(".print-layout__company-ar");
                if (enCol && arCol && enCol.getBoundingClientRect().left > arCol.getBoundingClientRect().left + 10) {
                  addDefect(
                    "warn",
                    "rtl_letterhead_flipped",
                    "Bilingual company letterhead reverses English (right) and Arabic (left) columns in RTL mode because .print-layout__company-header lacks dir='ltr'."
                  );
                }
              }
            }
            for (const [name, count] of seenNames.entries()) {
              if (count > 1) {
                addDefect(
                  "fail",
                  "duplicate_company_header",
                  `Duplicate company letterhead rendered ${count} times for "${name.slice(0, 50)}".`
                );
              }
            }
            const fallbacks = headers.filter((h) => h.querySelector(".print-layout__logo-fallback"));
            if (hasLogo && fallbacks.length > 0) {
              addDefect("fail", "missing_company_logo", "Company logo fell back to 'SB' placeholder instead of rendering uploaded logo.");
            }
          }

          // Check crushed summary KPI cards (e.g., 6-8 cards forced into a single horizontal row)
          const summaries = Array.from(layout.querySelectorAll("[data-print-summary]:not(p)")).filter(isVisible);
          for (const summary of summaries) {
            const cards = Array.from(summary.children).filter(isVisible);
            if (cards.length >= 5) {
              const minCardWidth = Math.min(...cards.map((c) => Math.round(c.getBoundingClientRect().width)));
              if (minCardWidth < 105) {
                addDefect(
                  "fail",
                  "crushed_summary_cards",
                  `${cards.length} KPI summary cards forced into 1 row (min card width ${minCardWidth}px < 105px), causing cramped vertical text wrapping.`
                );
              }
            }
          }

          // 3. Timestamps
          const timeNodes = Array.from(layout.querySelectorAll("[data-print-timestamp]")).filter(isVisible);
          if (timeNodes.length === 0) {
            addDefect("fail", "blank_timestamp", "No visible [data-print-timestamp] element found.");
          } else {
            for (const node of timeNodes) {
              const val = (node.textContent || "").trim();
              allTimestamps.push(val);
              if (!val || val === "—" || val === "-" || /invalid/i.test(val)) {
                addDefect("fail", "blank_timestamp", `Blank or placeholder print timestamp ("${val || "(empty)"}").`);
              }
            }
          }

          // Check empty/incomplete subtitle in title strip
          const subtitleEl = layout.querySelector(".print-layout__title-strip > div > p");
          if (subtitleEl && isVisible(subtitleEl)) {
            const sub = (subtitleEl.textContent || "").trim();
            if (/^[—\-–\s]+$/.test(sub) || /^(As of|حتى)$/i.test(sub)) {
              addDefect("warn", "incomplete_subtitle", `Title strip subtitle is missing date/period value ("${sub}").`);
            }
          }
        }

        // 4. Images check (logos, receipts, photos, QR codes)
        const images = Array.from(layout.querySelectorAll("img")).filter(isVisible);
        totalImages += images.length;
        for (const img of images) {
          if (!img.complete || img.naturalWidth === 0) {
            addDefect("fail", "broken_image", `Broken image in print output: alt="${img.alt || ""}" src="${img.getAttribute("src") || ""}".`);
          }
        }

        // 5. Table print-split & column-crush audit
        const tables = Array.from(layout.querySelectorAll("table")).filter(isVisible);
        totalTables += tables.length;
        for (const table of tables) {
          const tableRect = table.getBoundingClientRect();
          const tOverflow = Math.round(tableRect.width - layoutRect.width);
          if (tOverflow > 4) {
            maxOverflowPx = Math.max(maxOverflowPx, tOverflow);
            addDefect(
              "fail",
              "table_overflows_a4",
              `Table width (${Math.round(tableRect.width)}px) exceeds A4 layout width (${Math.round(layoutRect.width)}px) by +${tOverflow}px.`
            );
          }

          const thead = table.querySelector("thead");
          const rows = Array.from(table.querySelectorAll("tr")).filter(isVisible);
          if (!thead && rows.length > 1) {
            addDefect("fail", "table_missing_thead", "Table lacks <thead>; column headers will not repeat on multi-page splits.");
          } else if (thead) {
            const theadDisplay = getComputedStyle(thead).display;
            if (theadDisplay !== "table-header-group") {
              addDefect("fail", "thead_not_repeating", `Table <thead> computed display is "${theadDisplay}" (expected "table-header-group").`);
            }
          }

          let missingBreakAvoid = 0;
          let tallRowHeight = 0;
          for (const tr of rows) {
            const cs = getComputedStyle(tr);
            if (cs.breakInside !== "avoid" && cs.pageBreakInside !== "avoid") {
              missingBreakAvoid += 1;
            }
            const rRect = tr.getBoundingClientRect();
            if (rRect.height > vp.height * 0.85) {
              tallRowHeight = Math.max(tallRowHeight, Math.round(rRect.height));
            }
          }
          if (missingBreakAvoid > 0) {
            addDefect("warn", "table_row_split_risk", `${missingBreakAvoid} table row(s) missing break-inside: avoid.`);
          }
          if (tallRowHeight > 0) {
            addDefect("warn", "table_row_taller_than_page", `Table row height (${tallRowHeight}px) exceeds 85% of A4 page height and may split awkwardly.`);
          }

          // Check severely crushed table columns
          const headerCells = Array.from(table.querySelectorAll("thead th")).filter(isVisible);
          const crushed = [];
          for (const th of headerCells) {
            const thRect = th.getBoundingClientRect();
            const label = (th.textContent || "").trim();
            if (label.length >= 3 && thRect.width < 26) {
              crushed.push(`"${label}" (${Math.round(thRect.width)}px)`);
            }
          }
          if (crushed.length > 0) {
            addDefect("fail", "table_column_crushed", `Crushed table column(s) (<26px): ${crushed.slice(0, 4).join(", ")}.`);
          }
        }

        // 6. Clipped text & out-of-bounds element check
        const clippedSamples = [];
        const oobSamples = [];
        const elements = Array.from(layout.querySelectorAll("*")).filter(isVisible);
        for (const el of elements) {
          const tag = el.tagName.toLowerCase();
          if (["svg", "path", "img", "canvas", "table", "thead", "tbody", "tfoot", "tr"].includes(tag)) continue;
          const rect = el.getBoundingClientRect();

          // Out of bounds horizontally relative to layout box
          if (!isSheet) {
            const rightDiff = Math.round(rect.right - layoutRect.right);
            const leftDiff = Math.round(layoutRect.left - rect.left);
            if (rightDiff > 6 || leftDiff > 6) {
              const snippet = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40);
              if (snippet && oobSamples.length < 3) {
                oobSamples.push(`<${tag}> "${snippet}" (+${Math.max(rightDiff, leftDiff)}px)`);
              }
            }
          }

          // Clipped text via overflow hidden/clip
          if (
            el.closest(".print-layout__logo-box") ||
            el.classList.contains("label-sheet__line") ||
            el.classList.contains("label-sheet__cell") ||
            el.hasAttribute("data-employee-id-card")
          ) {
            continue;
          }
          const cs = getComputedStyle(el);
          const hasText = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent || "").trim().length > 0);
          if (hasText) {
            if ((cs.overflowX === "hidden" || cs.overflowX === "clip") && el.scrollWidth > el.clientWidth + 5) {
              const snippet = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40);
              if (clippedSamples.length < 3) {
                clippedSamples.push(`"${snippet}" (scrollW ${el.scrollWidth} > clientW ${el.clientWidth})`);
              }
            } else if ((cs.overflowY === "hidden" || cs.overflowY === "clip") && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 5) {
              const snippet = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40);
              if (clippedSamples.length < 3) {
                clippedSamples.push(`"${snippet}" (scrollH ${el.scrollHeight} > clientH ${el.clientHeight})`);
              }
            }
          }
        }
        if (oobSamples.length > 0) {
          addDefect("fail", "element_out_of_bounds", `Element(s) extend outside A4 bounds: ${oobSamples.join("; ")}.`);
        }
        if (clippedSamples.length > 0) {
          addDefect("fail", "clipped_text", `Clipped text detected: ${clippedSamples.join("; ")}.`);
        }

        // Sheet-specific overflow check (ID cards & labels)
        if (layoutFormat === "id-card-sheet") {
          const cards = Array.from(layout.querySelectorAll("[data-employee-id-card]")).filter(isVisible);
          for (const card of cards) {
            const cRect = card.getBoundingClientRect();
            const texts = Array.from(card.querySelectorAll("[data-card-text]")).filter(isVisible);
            for (const t of texts) {
              if (t.scrollWidth > t.clientWidth + 3 || t.getBoundingClientRect().bottom > cRect.bottom + 2) {
                addDefect(
                  "fail",
                  "id_card_text_clipped",
                  `ID card text overflows card bounds: "${(t.textContent || "").trim().slice(0, 35)}".`
                );
                break;
              }
            }
          }
        }

        // 7. Interactive controls accidentally visible inside print layout
        const leakedControls = Array.from(layout.querySelectorAll("button, input, select, textarea")).filter(isVisible);
        if (leakedControls.length > 0) {
          addDefect("fail", "leaked_form_controls", `${leakedControls.length} interactive control(s) remained visible inside print layout.`);
        }

        // 8. I18n / formatting polish checks (soft warnings)
        if (!isSheet) {
          if (currentLang === "ar") {
            // Check for hardcoded English table headers like "Total" in Arabic mode
            const thTexts = Array.from(layout.querySelectorAll("th"))
              .filter(isVisible)
              .map((th) => (th.textContent || "").trim());
            const englishHeaders = thTexts.filter((h) => /^(Total|Date|Amount|Status|Company|Account|Description|Reference|Balance|Current)$/i.test(h));
            if (englishHeaders.length > 0) {
              addDefect("warn", "untranslated_ar_header", `Untranslated English table header(s) in Arabic print: ${englishHeaders.join(", ")}.`);
            }
            if (/\bSAR\b/.test(text)) {
              addDefect("warn", "unlocalized_sar_in_ar", 'English currency code "SAR" appears in Arabic print (instead of "ر.س").');
            }
          }
          // Check for raw DB enum values shown to users in printouts
          const rawEnums = text.match(/\b(FIXED_TERM|INDEFINITE|WPS_BANK|PARTNER_FIXED_PAYOUT|VARIABLE_ASSET_RECEIPT|CREDIT_CUSTOMER|PENDING_ADMIN_APPROVAL|PENDING_APPROVAL)\b/g);
          if (rawEnums && rawEnums.length > 0) {
            const unique = Array.from(new Set(rawEnums));
            addDefect("warn", "raw_enum_in_print", `Raw enum code(s) printed: ${unique.join(", ")}.`);
          }
          // Check for untranslated status badges in Arabic mode
          if (currentLang === "ar") {
            const arEnums = text.match(/\b(DRAFT|OPEN|LOCKED|PARTIAL|UNPAID|PAID|ACTIVE|INACTIVE|INCOMING|OUTGOING|CASH|CARD|TRANSFER|MATCHED|UNMATCHED)\b/g);
            if (arEnums && arEnums.length > 0) {
              const unique = Array.from(new Set(arEnums)).slice(0, 5);
              addDefect("warn", "untranslated_enum_ar", `Untranslated English status/code(s) in Arabic print: ${unique.join(", ")}.`);
            }
          }
          // Check for unformatted money values missing 2 decimals (e.g. "50 SAR", "7.5 SAR", "2500 SAR")
          const badDecimals = text.match(/(?<![.\d])\d+(?:\.\d)?\s+SAR\b/g);
          if (badDecimals && badDecimals.length > 0) {
            const unique = Array.from(new Set(badDecimals)).slice(0, 4);
            addDefect("warn", "inconsistent_decimal_money", `Currency amount(s) missing 2-decimal formatting: ${unique.join(", ")}.`);
          }
        }
      }

      const totalLayoutHeight = layouts.reduce((sum, l) => sum + Math.round(l.getBoundingClientRect().height), 0);

      return {
        layoutCount: layouts.length,
        timestamps: Array.from(new Set(allTimestamps)),
        tableCount: totalTables,
        imageCount: totalImages,
        defects,
        metrics: {
          docScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: vp.width,
          totalLayoutHeight,
          printableHeight: vp.height,
          maxOverflowPx,
        },
      };
    },
    { lang, format, viewport, expectedHasLogo }
  );
}

async function captureLanguage(page, view, lang, contextInfo) {
  const modDir = path.join(OUT_DIR, view.module);
  ensureDir(modDir);
  const pngRel = `${view.module}/${view.id}-${lang}.png`;
  const pdfRel = `${view.module}/${view.id}-${lang}.pdf`;
  const pngAbs = path.join(OUT_DIR, pngRel);
  const pdfAbs = path.join(OUT_DIR, pdfRel);

  const consoleErrors = [];
  const httpErrors = [];
  const onConsole = (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  };
  const onResponse = (res) => {
    if (res.status() >= 400 && !res.url().includes("favicon")) {
      httpErrors.push(`${res.status()} ${new URL(res.url()).pathname}`);
    }
  };

  page.on("console", onConsole);
  page.on("response", onResponse);

  try {
    await page.emulateMedia({ media: "screen" });
    await page.setViewportSize(DESKTOP_VIEWPORT);

    if (lang === "en" || view.reloadPerLang) {
      await view.navigate(page, contextInfo);
      await waitForPageReady(page);
    }

    await setLanguage(page, lang);
    await waitForPageReady(page);

    if (view.prepare) {
      await view.prepare(page, lang, contextInfo);
      await waitForPageReady(page);
    }

    let studioInfo = { orientation: "portrait", format: view.format || "a4" };
    const preDefects = [];

    if (view.noPrintButton) {
      preDefects.push({
        severity: "fail",
        code: "missing_print_button",
        message: "Screen renders a <PrintLayout> in the DOM, but exposes NO Print button in the UI.",
      });
    } else {
      await view.triggerPrint(page, lang, contextInfo);
      studioInfo = await openAndConfirmPrintStudio(page);
    }

    const viewport =
      studioInfo.format === "labels" || studioInfo.format === "id-card-sheet"
        ? PRINT_VIEWPORTS.sheet
        : studioInfo.orientation === "landscape"
          ? PRINT_VIEWPORTS.landscape
          : PRINT_VIEWPORTS.portrait;

    await page.setViewportSize(viewport);
    await page.emulateMedia({ media: "print" });

    // Wait for fonts & all visible images inside print layouts to settle
    await page.evaluate(async () => {
      await document.fonts.ready;
      const imgs = Array.from(document.querySelectorAll("[data-print-layout]:not([data-print-excluded]) img"));
      await Promise.all(
        imgs.map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise((resolve) => {
            const done = () => resolve();
            img.addEventListener("load", done, { once: true });
            img.addEventListener("error", done, { once: true });
            window.setTimeout(done, 4000);
          });
        })
      );
    });
    await page.waitForTimeout(250);

    const domAudit = await auditPrintDom(page, {
      lang,
      format: studioInfo.format,
      viewport,
      expectedHasLogo: contextInfo.hasCompanyLogo,
    });

    await page.screenshot({ path: pngAbs, fullPage: true });
    const pdfBuf = await page.pdf({
      path: pdfAbs,
      format: "A4",
      preferCSSPageSize: true,
      printBackground: true,
    });
    const pdfPages = countPdfPages(pdfBuf);

    // Post-PDF page-count defect checks
    if ((studioInfo.format === "labels" || studioInfo.format === "id-card-sheet") && domAudit.layoutCount > 0 && pdfPages > domAudit.layoutCount) {
      domAudit.defects.push({
        severity: "fail",
        code: "blank_extra_pdf_page",
        message: `Fixed 297mm A4 sheet generated ${pdfPages} PDF page(s) for ${domAudit.layoutCount} sheet(s) — trailing blank page will waste sticker/card stock.`,
      });
    } else if (studioInfo.format === "a4" && pdfPages > 1 && domAudit.metrics?.totalLayoutHeight && domAudit.metrics?.printableHeight) {
      const rem = domAudit.metrics.totalLayoutHeight % domAudit.metrics.printableHeight;
      if (rem > 0 && rem < 150) {
        domAudit.defects.push({
          severity: "warn",
          code: "orphan_tail_page",
          message: `Multi-page A4 PDF (${pdfPages} pages) spills only ~${rem}px onto the final page (likely orphan signature block or 1-line footer).`,
        });
      }
    }

    // Clean up PrintOptionsDialog state via afterprint
    await page.evaluate(() => {
      window.dispatchEvent(new Event("afterprint"));
    });
    await page.emulateMedia({ media: "screen" });
    await page.setViewportSize(DESKTOP_VIEWPORT);

    const defects = [...preDefects, ...domAudit.defects];
    if (consoleErrors.length > 0) {
      defects.push({
        severity: "warn",
        code: "console_error",
        message: `Console error(s): ${consoleErrors.slice(0, 2).join(" | ").slice(0, 200)}`,
      });
    }
    if (httpErrors.length > 0) {
      defects.push({
        severity: "fail",
        code: "http_error",
        message: `HTTP error(s): ${Array.from(new Set(httpErrors)).slice(0, 3).join(", ")}`,
      });
    }

    const status = defects.some((d) => d.severity === "fail")
      ? "FAIL"
      : defects.some((d) => d.severity === "warn")
        ? "WARN"
        : "PASS";

    return {
      status,
      png: pngRel,
      pdf: pdfRel,
      orientation: studioInfo.orientation,
      format: studioInfo.format,
      pdfPages,
      timestamps: domAudit.timestamps,
      tableCount: domAudit.tableCount,
      imageCount: domAudit.imageCount,
      defects,
    };
  } catch (err) {
    // Capture diagnostic screenshot of stuck/error state if none was written yet
    let diagPng = null;
    try {
      await page.emulateMedia({ media: "screen" }).catch(() => {});
      await page.setViewportSize(DESKTOP_VIEWPORT).catch(() => {});
      await page.screenshot({ path: pngAbs, fullPage: false });
      diagPng = pngRel;
    } catch {
      // ignore screenshot fallback failure
    }
    const alertTexts = await page
      .locator('[role="alert"]:visible')
      .allTextContents()
      .catch(() => []);
    const extraAlert = alertTexts.filter(Boolean).join(" | ");
    // Attempt cleanup so subsequent views are unaffected
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint"))).catch(() => {});
    await page.emulateMedia({ media: "screen" }).catch(() => {});
    await page.setViewportSize(DESKTOP_VIEWPORT).catch(() => {});
    return {
      status: "FAIL",
      png: diagPng,
      pdf: null,
      orientation: "portrait",
      format: view.format || "a4",
      pdfPages: 0,
      timestamps: [],
      tableCount: 0,
      imageCount: 0,
      defects: [
        {
          severity: "fail",
          code: extraAlert ? "print_trigger_failed" : "capture_exception",
          message: extraAlert
            ? `Print pipeline failed with UI error: "${extraAlert}" (${err instanceof Error ? err.message.split("\n")[0] : String(err)})`
            : err instanceof Error
              ? err.message.split("\n")[0]
              : String(err),
        },
      ],
    };
  } finally {
    page.off("console", onConsole);
    page.off("response", onResponse);
  }
}

async function clickVisibleButton(page, regex) {
  const btn = page
    .locator("main button:visible")
    .filter({ hasText: regex })
    .first();
  await btn.waitFor({ state: "visible", timeout: 12000 });
  await page
    .waitForFunction(
      (el) => !el.disabled,
      await btn.elementHandle(),
      { timeout: 12000 }
    )
    .catch(() => {});
  await btn.click();
}

function buildViews(ctx) {
  const go = (route) => async (page) => {
    await page.goto(`${BASE_URL}${route}`, { waitUntil: "networkidle" });
  };

  const views = [
    // ======================== OVERVIEW ========================
    {
      module: "overview",
      moduleLabel: "Overview",
      id: "dashboard",
      name: "Executive Dashboard",
      route: "/",
      triggerLabel: "Print",
      navigate: go("/"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print|طباعة)$/),
    },
    {
      module: "overview",
      moduleLabel: "Overview",
      id: "alerts-expiry",
      name: "Expiry Alerts Watchlist",
      route: "/alerts",
      triggerLabel: "Print A4",
      navigate: go("/alerts"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "overview",
      moduleLabel: "Overview",
      id: "alerts-operational",
      name: "Operational Alerts Summary",
      route: "/alerts (Operational & Financial tab)",
      triggerLabel: "Print A4",
      navigate: go("/alerts"),
      prepare: async (page) => {
        await clickVisibleButton(page, /Operational & Financial|تشغيلي ومالي/);
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "overview",
      moduleLabel: "Overview",
      id: "approvals",
      name: "Approvals Audit Register",
      route: "/approvals",
      triggerLabel: "Print",
      navigate: go("/approvals"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print|طباعة)$/),
    },

    // ======================== OPERATIONS ========================
    {
      module: "operations",
      moduleLabel: "Daily Operations",
      id: "sales-list",
      name: "Daily Sales Register",
      route: "/sales",
      triggerLabel: "Print A4",
      navigate: go("/sales"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "operations",
      moduleLabel: "Daily Operations",
      id: "sales-detail",
      name: "Daily Sales & POS Settlement",
      route: `/sales/${ctx.saleId}`,
      triggerLabel: "Print A4",
      skipReason: ctx.saleId ? null : "No sale record in smoke DB",
      navigate: go(`/sales/${ctx.saleId}`),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "operations",
      moduleLabel: "Daily Operations",
      id: "bills-list",
      name: "Purchase Bills Register",
      route: "/bills",
      triggerLabel: "Print A4",
      navigate: go("/bills"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "operations",
      moduleLabel: "Daily Operations",
      id: "bills-detail",
      name: "Purchase Bill Voucher",
      route: `/bills/${ctx.billId}`,
      triggerLabel: "Print A4",
      skipReason: ctx.billId ? null : "No bill record in smoke DB",
      navigate: go(`/bills/${ctx.billId}`),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "operations",
      moduleLabel: "Daily Operations",
      id: "expenses-list",
      name: "Expenses Register",
      route: "/expenses",
      triggerLabel: "Print A4",
      navigate: go("/expenses"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "operations",
      moduleLabel: "Daily Operations",
      id: "expenses-detail",
      name: "Expense Voucher",
      route: `/expenses/${ctx.expenseId}`,
      triggerLabel: "Print A4",
      skipReason: ctx.expenseId ? null : "No expense record in smoke DB",
      navigate: go(`/expenses/${ctx.expenseId}`),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "operations",
      moduleLabel: "Daily Operations",
      id: "cash-control",
      name: "Cash Control Report",
      route: "/cash-control",
      triggerLabel: "Print A4",
      navigate: go("/cash-control"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "operations",
      moduleLabel: "Daily Operations",
      id: "settlements",
      name: "Card & Channel Settlements",
      route: "/settlements",
      triggerLabel: "Print A4",
      navigate: go("/settlements"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "operations",
      moduleLabel: "Daily Operations",
      id: "transfers",
      name: "Transfer & Status History",
      route: "/employees/transfers",
      triggerLabel: "Print A4",
      navigate: go("/employees/transfers"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },

    // ======================== FINANCE ========================
    {
      module: "finance",
      moduleLabel: "Finance & Accounting",
      id: "accounting-vouchers",
      name: "Journal Register (Vouchers)",
      route: "/accounting (Vouchers tab)",
      triggerLabel: "Print report",
      navigate: go("/accounting"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print report|طباعة التقرير)$/),
    },
    {
      module: "finance",
      moduleLabel: "Finance & Accounting",
      id: "accounting-voucher-detail",
      name: "Journal Voucher Detail",
      route: "/accounting (Voucher selected)",
      triggerLabel: "Print voucher",
      skipReason: ctx.hasVouchers ? null : "No journal vouchers in smoke DB",
      navigate: go("/accounting"),
      prepare: async (page) => {
        const viewBtn = page.locator("main table button:visible").filter({ hasText: /^(View|عرض)$/ }).first();
        if (await viewBtn.isVisible().catch(() => false)) {
          await viewBtn.click();
          await page.waitForTimeout(200);
        }
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print voucher|طباعة القيد)$/),
    },
    {
      module: "finance",
      moduleLabel: "Finance & Accounting",
      id: "accounting-ledger",
      name: "General Ledger Summary",
      route: "/accounting (Ledger tab)",
      triggerLabel: "Print report",
      navigate: go("/accounting"),
      prepare: async (page) => {
        await page.locator('main [role="tab"]:visible').filter({ hasText: /^(Ledger|الأستاذ)$/ }).first().click();
        await page.waitForTimeout(250);
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print report|طباعة التقرير)$/),
    },
    {
      module: "finance",
      moduleLabel: "Finance & Accounting",
      id: "accounting-bank-recon",
      name: "Bank Reconciliation Statement",
      route: "/accounting (Bank Reconciliation tab)",
      triggerLabel: "Print",
      skipReason: ctx.hasBankRecon ? null : "No bank reconciliation record in smoke DB",
      navigate: go("/accounting"),
      prepare: async (page) => {
        await page
          .locator('main [role="tab"]:visible')
          .filter({ hasText: /Bank Reconciliation|التسوية البنكية/ })
          .first()
          .click();
        await waitForPageReady(page);
        // Click first reconciliation card if not already selected
        const hasPrint = await page
          .locator("main button:visible")
          .filter({ hasText: /^(Print|طباعة)$/ })
          .first()
          .isVisible()
          .catch(() => false);
        if (!hasPrint) {
          const reconCard = page.locator("main section button:visible").filter({ hasText: /DRAFT|FINALIZED|202\d-/ }).first();
          await reconCard.waitFor({ state: "visible", timeout: 10000 });
          await reconCard.click();
          await waitForPageReady(page);
        }
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print|طباعة)$/),
    },
    {
      module: "finance",
      moduleLabel: "Finance & Accounting",
      id: "accounting-fiscal-periods",
      name: "Fiscal Periods Register",
      route: "/accounting (Fiscal Periods tab)",
      triggerLabel: "Print",
      navigate: go("/accounting"),
      prepare: async (page) => {
        await page
          .locator('main [role="tab"]:visible')
          .filter({ hasText: /Fiscal Periods|الفترات المالية/ })
          .first()
          .click();
        await waitForPageReady(page);
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print|طباعة)$/),
    },
    {
      module: "finance",
      moduleLabel: "Finance & Accounting",
      id: "ar-ap-aging",
      name: "A/P & A/R Aging Report",
      route: "/receivables-payables (Overview & Aging)",
      triggerLabel: "Print",
      navigate: go("/receivables-payables"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print|طباعة)$/),
    },
    {
      module: "finance",
      moduleLabel: "Finance & Accounting",
      id: "ar-ap-payments",
      name: "Party Payments Register",
      route: "/receivables-payables (Payments tab)",
      triggerLabel: "Print",
      navigate: go("/receivables-payables"),
      prepare: async (page) => {
        await page.locator("main nav button:visible").filter({ hasText: /^(Payments|المدفوعات)$/ }).first().click();
        await page.waitForTimeout(250);
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print|طباعة)$/),
    },
    {
      module: "finance",
      moduleLabel: "Finance & Accounting",
      id: "ar-ap-statement",
      name: "Statement of Account",
      route: "/receivables-payables (Statement tab)",
      triggerLabel: "Print",
      navigate: go("/receivables-payables"),
      prepare: async (page) => {
        await page
          .locator("main nav button:visible")
          .filter({ hasText: /Statement of Account|كشف حساب/ })
          .first()
          .click();
        await page.waitForTimeout(200);
        const inputs = page.locator("main section input:visible");
        const partyInput = inputs.nth(0);
        const currentVal = await partyInput.inputValue();
        if (!currentVal && ctx.customerId && ctx.companyId) {
          await inputs.nth(0).fill(String(ctx.customerId));
          await inputs.nth(1).fill(String(ctx.companyId));
          await inputs.nth(2).fill("2026-01-01");
          await inputs.nth(3).fill("2026-12-31");
          await clickVisibleButton(page, /^(Generate|إنشاء)$/);
          await waitForPageReady(page);
        }
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print|طباعة)$/),
    },
    {
      module: "finance",
      moduleLabel: "Finance & Accounting",
      id: "suppliers",
      name: "Suppliers Directory",
      route: "/suppliers",
      triggerLabel: "Print A4",
      navigate: go("/suppliers"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "finance",
      moduleLabel: "Finance & Accounting",
      id: "partners-list",
      name: "Partners Directory",
      route: "/partners",
      triggerLabel: "Print A4",
      navigate: go("/partners"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "finance",
      moduleLabel: "Finance & Accounting",
      id: "partner-statement",
      name: "Partner Statement",
      route: ctx.partnerId ? `/partners/${ctx.partnerId}` : "/partners/[id]",
      triggerLabel: "Print A4",
      skipReason: ctx.partnerId
        ? null
        : "No partner record in smoke DB (static audit note: components/partners-page.tsx L228-231 renders duplicate PrintCompanyHeader).",
      navigate: go(`/partners/${ctx.partnerId}`),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },

    // ======================== REPORTS ========================
    ...[
      ["report-executive-summary", "executive-summary", "Executive Financial Summary"],
      ["report-shop-pnl", "shop-pnl", "Shop-wise Profit & Loss"],
      ["report-balance-sheet", "balance-sheet", "Balance Sheet"],
      ["report-cash-flow", "cash-flow", "Cash Flow Statement"],
      ["report-budget-vs-actual", "budget-vs-actual", "Budget vs. Actual"],
      ["report-vat-summary", "vat-summary", "VAT Return Summary"],
      ["report-builder", "builder", "Universal Report Builder (GL)"],
    ].map(([id, reportType, name]) => ({
      module: "reports",
      moduleLabel: "Financial Reports",
      id,
      name,
      route: `/reports (${reportType})`,
      triggerLabel: "Print / PDF",
      navigate: go("/reports"),
      prepare: async (page) => {
        const typeSelect = page.locator("main form select:visible").first();
        await typeSelect.waitFor({ state: "visible", timeout: 12000 });
        const cur = await typeSelect.inputValue();
        if (cur !== reportType) {
          await typeSelect.selectOption(reportType);
          await clickVisibleButton(page, /^(Run report|عرض التقرير)$/);
          await waitForPageReady(page);
        }
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print \/ PDF|طباعة \/ PDF)$/),
    })),

    // ======================== HR & FLEET ========================
    {
      module: "hr-fleet",
      moduleLabel: "HR & Fleet",
      id: "employees-list",
      name: "Employee Directory",
      route: "/employees",
      triggerLabel: "Print A4",
      navigate: go("/employees"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "hr-fleet",
      moduleLabel: "HR & Fleet",
      id: "employee-dossier",
      name: "Employee Full Dossier",
      route: `/employees/${ctx.employeeId}`,
      triggerLabel: "Print A4 / PDF",
      skipReason: ctx.employeeId ? null : "No employee record in smoke DB",
      navigate: go(`/employees/${ctx.employeeId}`),
      prepare: async (page) => {
        const cb = page.locator('main input[type="checkbox"]:visible').first();
        if (await cb.isVisible().catch(() => false)) {
          if (!(await cb.isChecked())) await cb.check();
        }
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4 \/ PDF|طباعة A4 \/ PDF)$/),
    },
    {
      module: "hr-fleet",
      moduleLabel: "HR & Fleet",
      id: "employee-profile",
      name: "Employee Profile (A4)",
      route: `/employees/${ctx.employeeId} (Profile modal)`,
      triggerLabel: "Print Profile (A4) -> Print now",
      reloadPerLang: true,
      skipReason: ctx.employeeId ? null : "No employee record in smoke DB",
      navigate: go(`/employees/${ctx.employeeId}`),
      triggerPrint: async (page) => {
        await clickVisibleButton(page, /^(Print Profile \(A4\)|طباعة ملف الموظف)$/);
        const profileDialog = page.locator('[role="dialog"][aria-labelledby="profile-options-title"]');
        await profileDialog.waitFor({ state: "visible", timeout: 12000 });
        await page.waitForTimeout(400);
        await profileDialog.locator("button").filter({ hasText: /^(Print now|اطبع الآن)$/ }).first().click();
      },
    },
    {
      module: "hr-fleet",
      moduleLabel: "HR & Fleet",
      id: "employee-labels",
      name: "Employee Labels (A4 33-up Sheet)",
      route: "/employee-labels",
      triggerLabel: "Print / PDF",
      format: "labels",
      skipReason: ctx.employeeId ? null : "No employee record in smoke DB",
      navigate: go("/employee-labels"),
      prepare: async (page) => {
        const checkedCount = await page.locator('main input[type="checkbox"]:checked').count();
        if (checkedCount === 0) {
          await clickVisibleButton(page, /^(Select shown|تحديد الظاهر)$/);
        }
        // Wait for canvas text measurement to enable Print / PDF button
        const printBtn = page.locator("main button:visible").filter({ hasText: /^(Print \/ PDF|طباعة \/ PDF)$/ }).first();
        await printBtn.waitFor({ state: "visible", timeout: 12000 });
        await page.waitForFunction((el) => !el.disabled, await printBtn.elementHandle(), { timeout: 15000 });
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print \/ PDF|طباعة \/ PDF)$/),
    },
    {
      module: "hr-fleet",
      moduleLabel: "HR & Fleet",
      id: "employee-id-cards",
      name: "Employee ID Cards (A4 9-up Sheet)",
      route: "/employee-id-cards",
      triggerLabel: "Prepare cards -> Print A4",
      format: "id-card-sheet",
      skipReason: ctx.employeeId ? null : "No active approved employee in smoke DB",
      navigate: go("/employee-id-cards"),
      prepare: async (page) => {
        const printBtn = page.locator("main button:visible").filter({ hasText: /^(Print A4|طباعة A4)$/ }).first();
        if (!(await printBtn.isVisible().catch(() => false))) {
          await clickVisibleButton(page, /^(Select shown|تحديد الظاهر)$/);
          await clickVisibleButton(page, /^(Prepare cards|إعداد البطاقات)$/);
          await printBtn.waitFor({ state: "visible", timeout: 20000 });
        }
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "hr-fleet",
      moduleLabel: "HR & Fleet",
      id: "staff-ledger",
      name: "Staff Leave & Advances Statement",
      route: "/staff-ledger",
      triggerLabel: "Print A4",
      navigate: go("/staff-ledger"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "hr-fleet",
      moduleLabel: "HR & Fleet",
      id: "payroll-list",
      name: "Payroll Run Sheet (Draft)",
      route: "/payroll (Print list)",
      triggerLabel: "Print list",
      skipReason: ctx.payrollReady ? null : "No payroll run available",
      navigate: go("/payroll"),
      prepare: async (page) => {
        const printBtn = page.locator("main button:visible").filter({ hasText: /^(Print list|طباعة القائمة)$/ }).first();
        if (!(await printBtn.isVisible().catch(() => false))) {
          await clickVisibleButton(page, /^(View|عرض)$/);
          await printBtn.waitFor({ state: "visible", timeout: 12000 });
        }
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print list|طباعة القائمة)$/),
    },
    {
      module: "hr-fleet",
      moduleLabel: "HR & Fleet",
      id: "payroll-slip",
      name: "Employee Salary Slip (Draft)",
      route: "/payroll (Print slip)",
      triggerLabel: "Print slip",
      skipReason: ctx.payrollReady ? null : "No payroll run available",
      navigate: go("/payroll"),
      prepare: async (page) => {
        const printBtn = page.locator("main button:visible").filter({ hasText: /^(Print slip|طباعة المسير)$/ }).first();
        if (!(await printBtn.isVisible().catch(() => false))) {
          await clickVisibleButton(page, /^(View|عرض)$/);
          await printBtn.waitFor({ state: "visible", timeout: 12000 });
        }
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print slip|طباعة المسير)$/),
    },
    {
      module: "hr-fleet",
      moduleLabel: "HR & Fleet",
      id: "payroll-gosi",
      name: "GOSI Monthly Summary",
      route: "/payroll (Approved run -> GOSI summary)",
      triggerLabel: "Print GOSI summary",
      skipReason:
        "Requires an APPROVED payroll run (immutable via DB trigger; skipped intentionally to keep smoke DB clean).",
      navigate: go("/payroll"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print GOSI summary|طباعة ملخص التأمينات)$/),
    },
    {
      module: "hr-fleet",
      moduleLabel: "HR & Fleet",
      id: "vehicles-list",
      name: "Vehicle Directory",
      route: "/vehicles",
      triggerLabel: "Print A4",
      navigate: go("/vehicles"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "hr-fleet",
      moduleLabel: "HR & Fleet",
      id: "vehicle-detail",
      name: "Vehicle Details",
      route: `/vehicles/${ctx.vehicleId}`,
      triggerLabel: "Print A4 / PDF",
      skipReason: ctx.vehicleId ? null : "No vehicle record in smoke DB",
      navigate: go(`/vehicles/${ctx.vehicleId}`),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4 \/ PDF|طباعة A4 \/ PDF)$/),
    },

    // ======================== ORGANIZATION & SETTINGS ========================
    {
      module: "organization",
      moduleLabel: "Organization & Settings",
      id: "company-detail",
      name: "Company Details",
      route: `/companies/${ctx.companyId}`,
      triggerLabel: "Print A4 / PDF",
      skipReason: ctx.companyId ? null : "No company record in smoke DB",
      navigate: go(`/companies/${ctx.companyId}`),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4 \/ PDF|طباعة A4 \/ PDF)$/),
    },
    {
      module: "organization",
      moduleLabel: "Organization & Settings",
      id: "shops-list",
      name: "Shops Directory",
      route: "/shops",
      triggerLabel: "Print A4 / PDF",
      navigate: go("/shops"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4 \/ PDF|طباعة A4 \/ PDF)$/),
    },
    {
      module: "organization",
      moduleLabel: "Organization & Settings",
      id: "shop-detail",
      name: "Shop Details",
      route: `/shops/${ctx.shopId}`,
      triggerLabel: "Print A4 / PDF",
      skipReason: ctx.shopId ? null : "No shop record in smoke DB",
      navigate: go(`/shops/${ctx.shopId}`),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4 \/ PDF|طباعة A4 \/ PDF)$/),
    },
    {
      module: "organization",
      moduleLabel: "Organization & Settings",
      id: "users",
      name: "Users Directory",
      route: "/settings/lookups?section=users",
      triggerLabel: "Print / PDF",
      navigate: go("/settings/lookups?section=users"),
      triggerPrint: (page) => clickVisibleButton(page, /^(Print \/ PDF|طباعة \/ PDF)$/),
    },
    {
      module: "organization",
      moduleLabel: "Organization & Settings",
      id: "bank-accounts",
      name: "Bank Accounts Register",
      route: "/settings/lookups (Bank Accounts)",
      triggerLabel: "Print",
      navigate: go("/settings/lookups"),
      prepare: async (page) => {
        await page
          .locator("main nav button:visible")
          .filter({ hasText: /^(Bank Accounts|الحسابات البنكية)$/ })
          .first()
          .click();
        await waitForPageReady(page);
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print|طباعة)$/),
    },
    {
      module: "organization",
      moduleLabel: "Organization & Settings",
      id: "lookups-coa",
      name: "Chart of Accounts (COA)",
      route: "/settings/lookups (Chart of Accounts)",
      triggerLabel: "Print A4",
      navigate: go("/settings/lookups"),
      prepare: async (page) => {
        await page
          .locator("main nav button:visible")
          .filter({ hasText: /Chart of Accounts|دليل الحسابات/ })
          .first()
          .click();
        await waitForPageReady(page);
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print A4|طباعة A4)$/),
    },
    {
      module: "organization",
      moduleLabel: "Organization & Settings",
      id: "custom-fields",
      name: "Custom Fields Register",
      route: "/settings/lookups (Custom Fields)",
      triggerLabel: "Print",
      navigate: go("/settings/lookups"),
      prepare: async (page) => {
        await page
          .locator("main nav button:visible")
          .filter({ hasText: /^(Custom Fields|حقول مخصصة)$/ })
          .first()
          .click();
        await waitForPageReady(page);
        if (ctx.companyId) {
          const companySelect = page.locator("main section select:visible").first();
          await companySelect.waitFor({ state: "visible", timeout: 10000 });
          if (!(await companySelect.inputValue())) {
            await companySelect.selectOption(String(ctx.companyId));
            await waitForPageReady(page);
          }
        }
      },
      triggerPrint: (page) => clickVisibleButton(page, /^(Print|طباعة)$/),
    },
  ];

  return views;
}

async function ensureTempDraftPayroll(page, companyId) {
  const existing = await fetchJson(page, "/api/payroll");
  if (Array.isArray(existing) && existing.length > 0) {
    return { ready: true, tempRunId: null };
  }
  if (!companyId) return { ready: false, tempRunId: null };

  try {
    await page.goto(`${BASE_URL}/payroll`, { waitUntil: "networkidle" });
    await setLanguage(page, "en");
    await waitForPageReady(page);

    // Wait for /api/payroll/options to populate company dropdown
    const companySelect = page.locator("main select:visible").first();
    await companySelect.waitFor({ state: "visible", timeout: 12000 });
    await page.waitForFunction(
      (cid) => {
        const sel = document.querySelector("main select");
        return sel instanceof HTMLSelectElement && Array.from(sel.options).some((o) => o.value === cid);
      },
      String(companyId),
      { timeout: 12000 }
    );
    await companySelect.selectOption(String(companyId));
    await page.waitForTimeout(400);

    await clickVisibleButton(page, /^Select all$/);
    await page.waitForTimeout(200);
    const reviewCb = page.locator('main input[type="checkbox"]:visible').last();
    if (!(await reviewCb.isChecked())) await reviewCb.check();

    await clickVisibleButton(page, /^Preview$/);
    const saveBtn = page.locator("main button:visible").filter({ hasText: /^Save draft$/ }).first();
    await saveBtn.waitFor({ state: "visible", timeout: 12000 });
    await page.waitForFunction((el) => !el.disabled, await saveBtn.elementHandle(), { timeout: 15000 });
    await saveBtn.click();
    await waitForPageReady(page);
    await page.waitForTimeout(500);

    const after = await fetchJson(page, "/api/payroll");
    const created = Array.isArray(after) ? after.find((r) => r.status === "DRAFT") : null;
    if (created) {
      console.log(`[print-audit] Created temporary DRAFT payroll run #${created.id} for print audit.`);
      return { ready: true, tempRunId: String(created.id) };
    }
    const alerts = await page.locator('[role="alert"]:visible').allTextContents().catch(() => []);
    console.warn("[print-audit] Draft payroll not created; alerts:", alerts);
  } catch (err) {
    console.warn("[print-audit] Could not prepare temporary draft payroll run:", err instanceof Error ? err.message : err);
  }
  return { ready: false, tempRunId: null };
}

function generateGalleryHtml(report) {
  const modules = Array.from(
    new Map(report.views.map((v) => [v.module, v.moduleLabel])).entries()
  );

  const badgeHtml = (status) => {
    const cls =
      status === "PASS"
        ? "badge-pass"
        : status === "WARN"
          ? "badge-warn"
          : status === "FAIL"
            ? "badge-fail"
            : "badge-skip";
    return `<span class="badge ${cls}">${escapeHtml(status)}</span>`;
  };

  const renderLangPane = (label, data) => {
    if (!data) {
      return `<div class="lang-pane"><div class="pane-head"><strong>${escapeHtml(label)}</strong><span class="badge badge-skip">SKIPPED</span></div></div>`;
    }
    const fmtLabel =
      data.format === "labels"
        ? "A4 33-Label Sheet"
        : data.format === "id-card-sheet"
          ? "A4 9-Card ID Sheet"
          : `A4 ${data.orientation === "landscape" ? "Landscape" : "Portrait"}`;
    const defectList =
      data.defects.length === 0
        ? `<div class="defect-ok">✓ No automated layout defects detected</div>`
        : `<ul class="defect-list">${data.defects
            .map(
              (d) =>
                `<li class="defect-${d.severity}"><strong>${escapeHtml(d.code)}</strong>: ${escapeHtml(d.message)}</li>`
            )
            .join("")}</ul>`;
    const preview = data.png
      ? `<a class="thumb-wrap" href="${escapeHtml(data.png)}" data-lightbox="${escapeHtml(data.png)}" data-caption="${escapeHtml(label)} (${escapeHtml(fmtLabel)})"><img src="${escapeHtml(data.png)}" alt="${escapeHtml(label)} print preview" loading="lazy" /></a>`
      : `<div class="thumb-empty">No PNG captured</div>`;
    const pdfBtn = data.pdf
      ? `<a class="btn-pdf" href="${escapeHtml(data.pdf)}" target="_blank" rel="noopener">Open A4 PDF (${data.pdfPages || "?"}p)</a>`
      : "";
    const pngBtn = data.png
      ? `<a class="btn-png" href="${escapeHtml(data.png)}" target="_blank" rel="noopener">Full PNG</a>`
      : "";
    const ts = data.timestamps?.length ? escapeHtml(data.timestamps[0]) : "—";
    return `<div class="lang-pane">
      <div class="pane-head">
        <div><strong>${escapeHtml(label)}</strong> ${badgeHtml(data.status)}</div>
        <div class="pane-actions">${pdfBtn}${pngBtn}</div>
      </div>
      <div class="pane-meta">
        <span>${escapeHtml(fmtLabel)}</span>
        <span>Tables: ${data.tableCount}</span>
        <span>Images: ${data.imageCount}</span>
        <span>Timestamp: ${ts}</span>
      </div>
      ${preview}
      ${defectList}
    </div>`;
  };

  const sectionsHtml = modules
    .map(([modId, modLabel]) => {
      const modViews = report.views.filter((v) => v.module === modId);
      const cardsHtml = modViews
        .map((v) => {
          const skipBlock = v.skipReason
            ? `<div class="skip-note">Skipped: ${escapeHtml(v.skipReason)}</div>`
            : `<div class="pane-grid">${renderLangPane("English (LTR)", v.en)}${renderLangPane("Arabic (RTL)", v.ar)}</div>`;
          return `<article class="view-card" data-status="${escapeHtml(v.overallStatus)}" data-module="${escapeHtml(v.module)}" data-search="${escapeHtml(`${v.name} ${v.route} ${v.id} ${v.moduleLabel}`.toLowerCase())}">
            <header class="card-head">
              <div>
                <h3>${escapeHtml(v.name)} ${badgeHtml(v.overallStatus)}</h3>
                <p class="card-route"><code>${escapeHtml(v.route)}</code> · Trigger: <span>${escapeHtml(v.triggerLabel)}</span></p>
              </div>
              <span class="card-id">${escapeHtml(v.module)}/${escapeHtml(v.id)}</span>
            </header>
            ${skipBlock}
          </article>`;
        })
        .join("\n");

      return `<section class="module-section" id="mod-${escapeHtml(modId)}" data-module-section="${escapeHtml(modId)}">
        <h2 class="module-title">${escapeHtml(modLabel)} <span class="module-count">(${modViews.length})</span></h2>
        ${cardsHtml}
      </section>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Shehry_Biz — Visual Print Audit Gallery</title>
<style>
  :root { --navy: #0b1f3a; --gold: #c89b3c; --bg: #f1f5f9; --surface: #ffffff; --border: #cbd5e1; --muted: #475569; --pass: #15803d; --warn: #b45309; --fail: #b91c1c; --skip: #64748b; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: #0f172a; line-height: 1.45; }
  .top-header { background: var(--navy); color: #fff; padding: 20px 28px; border-bottom: 3px solid var(--gold); }
  .top-header h1 { margin: 0 0 6px; font-size: 22px; }
  .top-header p { margin: 0; font-size: 13px; color: #cbd5e1; }
  .stats-bar { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 14px; }
  .stat { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.16); border-radius: 10px; padding: 8px 14px; min-width: 110px; }
  .stat span { display: block; font-size: 11px; color: #cbd5e1; text-transform: uppercase; letter-spacing: 0.04em; }
  .stat strong { font-size: 20px; }
  .toolbar { position: sticky; top: 0; z-index: 20; background: var(--surface); border-bottom: 1px solid var(--border); padding: 12px 28px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
  .filter-group { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .filter-btn { border: 1px solid var(--border); background: #fff; color: #0f172a; border-radius: 8px; padding: 6px 12px; font-size: 13px; font-weight: 600; cursor: pointer; }
  .filter-btn.active { background: var(--navy); color: #fff; border-color: var(--navy); }
  .nav-pills a { text-decoration: none; color: var(--navy); font-size: 12px; font-weight: 600; padding: 5px 10px; border-radius: 999px; background: #e2e8f0; }
  .nav-pills a:hover { background: var(--gold); color: var(--navy); }
  .search-input { border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; font-size: 13px; min-width: 220px; }
  main { max-width: 1520px; margin: 0 auto; padding: 20px 28px 60px; }
  .module-section { margin-bottom: 32px; }
  .module-title { font-size: 18px; margin: 0 0 14px; padding-bottom: 6px; border-bottom: 2px solid var(--gold); color: var(--navy); }
  .module-count { font-size: 14px; color: var(--muted); font-weight: 500; }
  .view-card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; margin-bottom: 18px; overflow: hidden; box-shadow: 0 1px 3px rgba(15,23,42,0.06); }
  .card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 10px; padding: 14px 18px; background: #f8fafc; border-bottom: 1px solid var(--border); }
  .card-head h3 { margin: 0 0 4px; font-size: 16px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .card-route { margin: 0; font-size: 12px; color: var(--muted); }
  .card-route code { background: #e2e8f0; padding: 1px 6px; border-radius: 4px; color: #0f172a; }
  .card-id { font-family: ui-monospace, Consolas, monospace; font-size: 11px; color: var(--muted); background: #e2e8f0; padding: 3px 8px; border-radius: 6px; }
  .badge { display: inline-block; font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px; letter-spacing: 0.03em; }
  .badge-pass { background: #dcfce7; color: var(--pass); }
  .badge-warn { background: #fef3c7; color: var(--warn); }
  .badge-fail { background: #fee2e2; color: var(--fail); }
  .badge-skip { background: #e2e8f0; color: var(--skip); }
  .pane-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; padding: 16px; }
  @media (max-width: 980px) { .pane-grid { grid-template-columns: 1fr; } }
  .lang-pane { border: 1px solid var(--border); border-radius: 10px; padding: 12px; background: #fcfcfd; display: flex; flex-direction: column; gap: 10px; }
  .pane-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; }
  .pane-actions { display: flex; gap: 6px; }
  .btn-pdf, .btn-png { text-decoration: none; font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 6px; }
  .btn-pdf { background: var(--navy); color: #fff; }
  .btn-pdf:hover { background: #1e3a5f; }
  .btn-png { background: #e2e8f0; color: #0f172a; }
  .btn-png:hover { background: #cbd5e1; }
  .pane-meta { display: flex; flex-wrap: wrap; gap: 10px; font-size: 11px; color: var(--muted); }
  .thumb-wrap { display: block; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: #fff; max-height: 460px; overflow-y: auto; cursor: zoom-in; }
  .thumb-wrap img { display: block; width: 100%; height: auto; }
  .thumb-empty { padding: 36px; text-align: center; color: var(--muted); border: 1px dashed var(--border); border-radius: 8px; font-size: 13px; }
  .defect-ok { font-size: 12px; font-weight: 600; color: var(--pass); background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 6px 10px; }
  .defect-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
  .defect-list li { font-size: 12px; padding: 6px 10px; border-radius: 8px; word-break: break-word; }
  .defect-fail { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
  .defect-warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; }
  .skip-note { padding: 16px 18px; font-size: 13px; color: var(--muted); background: #f8fafc; }
  .hidden { display: none !important; }
  #lightbox { position: fixed; inset: 0; z-index: 100; background: rgba(15,23,42,0.88); display: none; flex-direction: column; align-items: center; justify-content: center; padding: 24px; }
  #lightbox.open { display: flex; }
  #lightbox-bar { width: 100%; max-width: 1200px; display: flex; justify-content: space-between; align-items: center; color: #fff; margin-bottom: 10px; font-size: 14px; }
  #lightbox-close { background: var(--gold); color: var(--navy); border: 0; border-radius: 6px; padding: 6px 14px; font-weight: 700; cursor: pointer; }
  #lightbox-body { max-width: 1200px; max-height: 85vh; overflow: auto; background: #fff; border-radius: 8px; padding: 10px; }
  #lightbox-img { display: block; max-width: 100%; height: auto; }
</style>
</head>
<body>
<header class="top-header">
  <h1>Shehry_Biz — Visual Print Audit Gallery</h1>
  <p>Generated ${escapeHtml(report.generatedAt)} against <code>${escapeHtml(report.baseUrl)}</code> (real Print Preview Studio pipeline · Chromium print media + A4 PDF)</p>
  <div class="stats-bar">
    <div class="stat"><span>Total Screens</span><strong>${report.summary.total}</strong></div>
    <div class="stat"><span>Captured (EN+AR)</span><strong>${report.summary.captured}</strong></div>
    <div class="stat"><span>Pass</span><strong style="color:#86efac">${report.summary.pass}</strong></div>
    <div class="stat"><span>Warnings</span><strong style="color:#fcd34d">${report.summary.warn}</strong></div>
    <div class="stat"><span>Defects (Fail)</span><strong style="color:#fca5a5">${report.summary.fail}</strong></div>
    <div class="stat"><span>Data-Gated / Skipped</span><strong style="color:#cbd5e1">${report.summary.skipped}</strong></div>
  </div>
</header>

<div class="toolbar">
  <div class="filter-group">
    <button type="button" class="filter-btn active" data-filter="ALL">All (${report.summary.total})</button>
    <button type="button" class="filter-btn" data-filter="FAIL">Defects / Fail (${report.summary.fail})</button>
    <button type="button" class="filter-btn" data-filter="ISSUES">Fail + Warn (${report.summary.fail + report.summary.warn})</button>
    <button type="button" class="filter-btn" data-filter="PASS">Pass Only (${report.summary.pass})</button>
    <input type="search" id="search" class="search-input" placeholder="Filter by screen name or route..." />
  </div>
  <div class="filter-group nav-pills">
    ${modules.map(([id, label]) => `<a href="#mod-${escapeHtml(id)}">${escapeHtml(label)}</a>`).join("")}
  </div>
</div>

<main>
  ${sectionsHtml}
</main>

<div id="lightbox" role="dialog" aria-modal="true">
  <div id="lightbox-bar">
    <span id="lightbox-caption"></span>
    <button type="button" id="lightbox-close">Close (Esc)</button>
  </div>
  <div id="lightbox-body"><img id="lightbox-img" alt="Full size print preview" /></div>
</div>

<script>
  const buttons = Array.from(document.querySelectorAll(".filter-btn"));
  const cards = Array.from(document.querySelectorAll(".view-card"));
  const sections = Array.from(document.querySelectorAll(".module-section"));
  const search = document.getElementById("search");
  let activeFilter = "ALL";

  function applyFilters() {
    const q = (search.value || "").trim().toLowerCase();
    for (const card of cards) {
      const st = card.dataset.status;
      const matchesStatus =
        activeFilter === "ALL" ||
        (activeFilter === "FAIL" && st === "FAIL") ||
        (activeFilter === "ISSUES" && (st === "FAIL" || st === "WARN")) ||
        (activeFilter === "PASS" && st === "PASS");
      const matchesQuery = !q || (card.dataset.search || "").includes(q);
      card.classList.toggle("hidden", !(matchesStatus && matchesQuery));
    }
    for (const sec of sections) {
      const anyVisible = sec.querySelectorAll(".view-card:not(.hidden)").length > 0;
      sec.classList.toggle("hidden", !anyVisible);
    }
  }

  for (const btn of buttons) {
    btn.addEventListener("click", () => {
      activeFilter = btn.dataset.filter;
      for (const b of buttons) b.classList.toggle("active", b === btn);
      applyFilters();
    });
  }
  search.addEventListener("input", applyFilters);

  const lb = document.getElementById("lightbox");
  const lbImg = document.getElementById("lightbox-img");
  const lbCap = document.getElementById("lightbox-caption");
  const closeLb = () => lb.classList.remove("open");
  document.getElementById("lightbox-close").addEventListener("click", closeLb);
  lb.addEventListener("click", (e) => { if (e.target === lb) closeLb(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeLb(); });

  for (const a of document.querySelectorAll("[data-lightbox]")) {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      lbImg.src = a.dataset.lightbox;
      lbCap.textContent = a.dataset.caption || "";
      lb.classList.add("open");
    });
  }
</script>
</body>
</html>`;
}

async function main() {
  ensureDir(OUT_DIR);
  if (process.argv.includes("--rebuild-gallery")) {
    const report = JSON.parse(fs.readFileSync(path.join(OUT_DIR, "audit-results.json"), "utf8"));
    fs.writeFileSync(path.join(OUT_DIR, "index.html"), generateGalleryHtml(report), "utf8");
    console.log(`[print-audit] Rebuilt gallery: ${path.join(OUT_DIR, "index.html")}`);
    return;
  }
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: DESKTOP_VIEWPORT,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();

  // Stub window.print so PrintOptionsDialog executes its full real pipeline without opening OS dialog
  await page.addInitScript(() => {
    window.__printAuditCount = 0;
    window.print = () => {
      window.__printAuditCount += 1;
    };
  });

  let tempPayrollId = null;

  try {
    console.log(`[print-audit] Signing in as ${ADMIN_USER} at ${BASE_URL}...`);
    await login(page);

    // Discover live [SMOKE] record IDs
    const [companies, shops, employees, vehicles, salesData, billsData, expensesData, accountingData, rpData, partnersData, recons] =
      await Promise.all([
        fetchJson(page, "/api/companies"),
        fetchJson(page, "/api/shops"),
        fetchJson(page, "/api/employees"),
        fetchJson(page, "/api/vehicles"),
        fetchJson(page, "/api/sales?scope=all"),
        fetchJson(page, "/api/bills?scope=all"),
        fetchJson(page, "/api/expenses?scope=all"),
        fetchJson(page, "/api/accounting?scope=all"),
        fetchJson(page, "/api/receivables-payables?scope=all&asOf=2026-12-16"),
        fetchJson(page, "/api/partners?scope=all"),
        fetchJson(page, "/api/bank-reconciliations"),
      ]);

    const firstCompany = Array.isArray(companies) ? companies[0] : null;
    const companyId = firstCompany ? String(firstCompany.id) : null;
    const hasCompanyLogo = Boolean(firstCompany?.logoUrl);
    const shopId = Array.isArray(shops) && shops[0] ? String(shops[0].id) : null;
    const empList = Array.isArray(employees) ? employees : employees?.employees || [];
    const employeeId = empList[0] ? String(empList[0].id) : null;
    const vehList = Array.isArray(vehicles) ? vehicles : vehicles?.vehicles || [];
    const vehicleId = vehList[0] ? String(vehList[0].id) : null;
    const saleRows = salesData?.sales || salesData?.rows || (Array.isArray(salesData) ? salesData : []);
    const saleId = saleRows[0] ? String(saleRows[0].id) : null;
    const billRows = billsData?.bills || billsData?.rows || (Array.isArray(billsData) ? billsData : []);
    const billId = billRows[0] ? String(billRows[0].id) : null;
    const expRows = expensesData?.expenses || expensesData?.rows || (Array.isArray(expensesData) ? expensesData : []);
    const expenseId = expRows[0] ? String(expRows[0].id) : null;
    const hasVouchers = Boolean(accountingData?.entries?.length);
    const customerId = rpData?.customers?.[0] ? String(rpData.customers[0].id) : null;
    const partnerList = partnersData?.partners || (Array.isArray(partnersData) ? partnersData : []);
    const partnerId = partnerList[0] ? String(partnerList[0].id) : null;
    const hasBankRecon = Array.isArray(recons) && recons.length > 0;

    // Prepare temporary DRAFT payroll run if none exists (will be deleted in finally)
    const payrollState = await ensureTempDraftPayroll(page, companyId);
    tempPayrollId = payrollState.tempRunId;

    const ctx = {
      companyId,
      hasCompanyLogo,
      shopId,
      employeeId,
      vehicleId,
      saleId,
      billId,
      expenseId,
      hasVouchers,
      customerId,
      partnerId,
      hasBankRecon,
      payrollReady: payrollState.ready,
    };
    console.log("[print-audit] Live smoke context:", JSON.stringify(ctx));

    const views = buildViews(ctx);
    const results = [];

    for (let i = 0; i < views.length; i += 1) {
      const view = views[i];
      const prefix = `[${String(i + 1).padStart(2, "0")}/${views.length}] ${view.module}/${view.id}`;
      if (view.skipReason) {
        console.log(`${prefix} -> SKIP (${view.skipReason})`);
        results.push({
          module: view.module,
          moduleLabel: view.moduleLabel,
          id: view.id,
          name: view.name,
          route: view.route,
          triggerLabel: view.triggerLabel,
          skipReason: view.skipReason,
          overallStatus: "SKIPPED",
          en: null,
          ar: null,
        });
        continue;
      }

      const en = await captureLanguage(page, view, "en", ctx);
      const ar = await captureLanguage(page, view, "ar", ctx);
      const overallStatus =
        en.status === "FAIL" || ar.status === "FAIL"
          ? "FAIL"
          : en.status === "WARN" || ar.status === "WARN"
            ? "WARN"
            : "PASS";

      console.log(
        `${prefix} -> ${overallStatus} (EN: ${en.status} [${en.pdfPages}p, ${en.defects.length} notes] | AR: ${ar.status} [${ar.pdfPages}p, ${ar.defects.length} notes])`
      );

      results.push({
        module: view.module,
        moduleLabel: view.moduleLabel,
        id: view.id,
        name: view.name,
        route: view.route,
        triggerLabel: view.triggerLabel,
        skipReason: null,
        overallStatus,
        en,
        ar,
      });
    }

    const summary = {
      total: results.length,
      captured: results.filter((r) => !r.skipReason).length,
      pass: results.filter((r) => r.overallStatus === "PASS").length,
      warn: results.filter((r) => r.overallStatus === "WARN").length,
      fail: results.filter((r) => r.overallStatus === "FAIL").length,
      skipped: results.filter((r) => r.overallStatus === "SKIPPED").length,
    };

    const report = {
      generatedAt: new Date().toISOString(),
      baseUrl: BASE_URL,
      smokeContext: ctx,
      summary,
      views: results,
    };

    fs.writeFileSync(path.join(OUT_DIR, "audit-results.json"), JSON.stringify(report, null, 2), "utf8");
    fs.writeFileSync(path.join(OUT_DIR, "index.html"), generateGalleryHtml(report), "utf8");

    console.log("\n[print-audit] Complete:", JSON.stringify(summary));
    console.log(`[print-audit] Gallery: ${path.join(OUT_DIR, "index.html")}`);
  } finally {
    if (tempPayrollId) {
      try {
        const delRes = await page.request.delete(`${BASE_URL}/api/payroll/${tempPayrollId}`, {
          headers: { origin: BASE_URL },
        });
        console.log(`[print-audit] Cleaned up temporary DRAFT payroll run #${tempPayrollId}: HTTP ${delRes.status()}`);
      } catch (err) {
        console.warn(`[print-audit] Failed to clean up temp payroll run #${tempPayrollId}:`, err);
      }
    }
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[print-audit] Fatal error:", err);
  process.exit(1);
});
