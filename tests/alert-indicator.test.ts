import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AlertBell, AlertDropdownContent, actionableAlertCount } from "../components/alert-bell";

test("bell displays the alert light only for action-required alerts", () => {
  const data = { summary: { EXPIRED: 0, URGENT: 0, UPCOMING: 0, VALID: 1 }, items: [], companies: [], shops: [] };
  const render = () => renderToStaticMarkup(createElement(AlertBell, { data, error: false, ar: false }));
  assert.doesNotMatch(render(), /animate-ping/);
  data.summary.UPCOMING = 1;
  assert.match(render(), /animate-ping/);
});

test("dropdown groups all expiry and operational alerts with their counts and links", () => {
  const data = { summary: { EXPIRED: 1, URGENT: 0, UPCOMING: 0, VALID: 0 }, companies: [], shops: [],
    items: [{ entityType: "EMPLOYEE" as const, entityId: "1", code: "EMP-1", nameEn: "Staff", nameAr: "موظف", shop: null,
      company: { id: "1", companySlot: 1, nameEn: "Company", nameAr: "شركة" }, docType: "PASSPORT" as const,
      documentLabel: { en: "Passport", ar: "جواز السفر" }, expiryDate: "2026-01-01", daysRemaining: -1, severity: "EXPIRED" as const, detailUrl: "/employees/1" }],
    operationalSummary: { critical: 1, attention: 0, pending: 0 },
    operational: [{ id: "cash-1", priority: "Critical" as const, category: "CASH_VARIANCE" as const, titleEn: "High cash variance", titleAr: "فرق نقدي مرتفع",
      detailEn: "Check branch cash", detailAr: "راجع نقد الفرع", companyId: "1", shopId: "1", detailUrl: "/cash-control" }] };
  const english = renderToStaticMarkup(createElement(AlertDropdownContent, { data, ar: false, onNavigate: () => undefined }));
  const arabic = renderToStaticMarkup(createElement(AlertDropdownContent, { data, ar: true, onNavigate: () => undefined }));
  assert.equal(actionableAlertCount(data), 2);
  assert.match(english, /Document expiry/); assert.match(english, /High cash variance/);
  assert.match(english, /href="\/employees\/1"/); assert.match(english, /href="\/cash-control"/);
  assert.match(arabic, /تنبيهات الوثائق/); assert.match(arabic, /فرق نقدي مرتفع/);
});

test("shared alert count includes expiry and operational alerts", () => {
  const data = { summary: { EXPIRED: 3, URGENT: 4, UPCOMING: 5, VALID: 99 }, items: [], companies: [], shops: [],
    operationalSummary: { critical: 6, attention: 7, pending: 8 } };
  assert.equal(actionableAlertCount(data), 33);
  assert.match(renderToStaticMarkup(createElement(AlertBell, { data, error: false, ar: false })), />33</);
});
