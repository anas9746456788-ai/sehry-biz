import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AlertBell } from "../components/alert-bell";

test("bell displays the alert light only for action-required alerts", () => {
  const data = { summary: { EXPIRED: 0, URGENT: 0, UPCOMING: 0, VALID: 1 }, items: [], companies: [], shops: [] };
  const render = () => renderToStaticMarkup(createElement(AlertBell, { data, error: false, ar: false }));
  assert.doesNotMatch(render(), /animate-ping/);
  data.summary.UPCOMING = 1;
  assert.match(render(), /animate-ping/);
});
