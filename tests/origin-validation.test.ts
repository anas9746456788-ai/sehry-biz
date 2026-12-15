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

test("x-original-host is accepted for a forwarded HTTPS Origin", () => {
  const request = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://mobile-example.devtunnels.ms",
      host: "internal:3000",
      "x-original-host": "mobile-example.devtunnels.ms",
      "x-forwarded-proto": "http",
    },
  });
  assert.doesNotThrow(() => assertSameOrigin(request));
});

test("RFC Forwarded host and proto are accepted", () => {
  const request = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://public.example",
      host: "internal:3000",
      forwarded: "for=192.0.2.1;host=public.example:443;proto=https",
    },
  });
  assert.doesNotThrow(() => assertSameOrigin(request));
});

test("default HTTPS and HTTP ports are normalized", () => {
  const httpsRequest = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://public.example",
      "x-forwarded-host": "public.example:443",
      "x-forwarded-proto": "https",
    },
  });
  assert.doesNotThrow(() => assertSameOrigin(httpsRequest));

  const httpRequest = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "http://localhost",
      host: "localhost:80",
      "x-forwarded-proto": "http",
    },
  });
  assert.doesNotThrow(() => assertSameOrigin(httpRequest));
});

test("Dev Tunnels HTTPS Origin remains accepted when forwarded proto says HTTP", () => {
  const request = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://abc-3000.devtunnels.ms",
      host: "internal:3000",
      "x-forwarded-host": "abc-3000.devtunnels.ms",
      "x-forwarded-proto": "http",
    },
  });
  assert.doesNotThrow(() => assertSameOrigin(request));
});

test("comma-separated forwarded host and proto use first values", () => {
  const request = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://public.example",
      "x-forwarded-host": "public.example, edge.internal",
      "x-forwarded-proto": "https, http",
    },
  });
  assert.doesNotThrow(() => assertSameOrigin(request));
});

test("loopback Origin with public Dev Tunnels forwarded host and HTTPS is accepted", () => {
  const request = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      host: "localhost:3000",
      "x-forwarded-host": "hprcj8gf-3000.inc1.devtunnels.ms",
      "x-forwarded-proto": "https",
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

test("HTTP Origin cannot be accepted from an HTTPS forwarded proto mismatch", () => {
  const request = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "http://public.example",
      "x-forwarded-host": "public.example",
      "x-forwarded-proto": "https",
    },
  });
  assert.throws(() => assertSameOrigin(request), (error: unknown) =>
    error instanceof ApiError && error.status === 403 && error.code === "INVALID_ORIGIN");
});
