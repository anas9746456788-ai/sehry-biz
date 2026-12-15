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

test("spoofed forwarded host lists are rejected even when the first host matches", () => {
  const request = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://public.example",
      host: "internal:3000",
      "x-forwarded-host": "public.example, edge.internal",
      "x-forwarded-proto": "https, http",
    },
  });
  assert.throws(() => assertSameOrigin(request), { status: 403, code: "INVALID_ORIGIN" });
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

test("a secondary proxy host or Host cannot override the selected forwarded host", () => {
  const request = new Request("http://internal:3000/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://public.example",
      host: "public.example",
      "x-forwarded-host": "proxy.example",
      "x-original-host": "public.example",
      "x-forwarded-proto": "https",
    },
  });
  assert.throws(() => assertSameOrigin(request), { status: 403, code: "INVALID_ORIGIN" });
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

test("production rejects loopback and spoofed proxy origins but accepts configured HTTPS origins", () => {
  const { NODE_ENV, APP_ORIGIN, APP_ALLOWED_ORIGINS } = process.env;
  const request = (origin: string, host = "localhost:3000") => new Request("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers: { origin, host, "x-forwarded-host": "public.example", "x-forwarded-proto": "https" },
  });
  try {
    Reflect.set(process.env, "NODE_ENV", "production");
    delete process.env.APP_ORIGIN;
    delete process.env.APP_ALLOWED_ORIGINS;
    assert.throws(() => assertSameOrigin(request("http://localhost:3000")), { status: 403, code: "INVALID_ORIGIN" });
    assert.throws(() => assertSameOrigin(request("https://public.example")), { status: 403, code: "INVALID_ORIGIN" });
    process.env.APP_ORIGIN = "https://public.example:443";
    process.env.APP_ALLOWED_ORIGINS = "https://public.devtunnels.ms";
    assert.doesNotThrow(() => assertSameOrigin(request("https://public.example")));
    assert.doesNotThrow(() => assertSameOrigin(request("https://public.devtunnels.ms")));
    assert.throws(() => assertSameOrigin(request("http://localhost:3000")), { status: 403, code: "INVALID_ORIGIN" });
    assert.throws(() => assertSameOrigin(request("http://public.example")), { status: 403, code: "INVALID_ORIGIN" });
    process.env.APP_ALLOWED_ORIGINS = "http://localhost:3000";
    assert.doesNotThrow(() => assertSameOrigin(request("http://localhost:3000")));
  } finally {
    for (const [key, value] of Object.entries({ NODE_ENV, APP_ORIGIN, APP_ALLOWED_ORIGINS })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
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
