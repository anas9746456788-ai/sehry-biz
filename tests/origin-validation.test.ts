import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, assertSameOrigin } from "../lib/api";

test("same-origin localhost validation accepts matching Origin", () => {
  const request = new Request("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers: { origin: "http://localhost:3000", host: "localhost:3000" },
  });
  assert.doesNotThrow(() => assertSameOrigin(request));
});

test("forwarded devtunnel HTTPS host and proto validate against public Origin", () => {
  const request = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://mobile-example.devtunnels.ms",
      host: "internal:3000",
      "x-forwarded-host": "mobile-example.devtunnels.ms",
      "x-forwarded-proto": "https",
    },
  });
  assert.doesNotThrow(() => assertSameOrigin(request));
});

test("forwarded header lists use the first public host and proto", () => {
  const request = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://public.example",
      host: "internal:3000",
      "x-forwarded-host": "public.example, edge.internal",
      "x-forwarded-proto": "https, http",
    },
  });
  assert.doesNotThrow(() => assertSameOrigin(request));
});

test("mismatched cross-site Origin remains rejected", () => {
  const request = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://attacker.example",
      host: "internal:3000",
      "x-forwarded-host": "mobile-example.devtunnels.ms",
      "x-forwarded-proto": "https",
    },
  });
  assert.throws(() => assertSameOrigin(request), (error: unknown) =>
    error instanceof ApiError && error.status === 403 && error.code === "INVALID_ORIGIN");
});
