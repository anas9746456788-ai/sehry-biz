import { expect, type APIResponse, type Frame, type Locator, type Page, type Request, type Response } from "@playwright/test";

export type RecordId = { id: string };
export type Role = "FULL_ACCESS_ADMIN" | "ACCOUNTANT" | "SHOP_MANAGER";
export type Credentials = { username: string; password: string };

export const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
export const field = (scope: Page | Locator, name: string) => scope.getByLabel(name, { exact: true }).locator("visible=true")
  .or(scope.getByRole("combobox", { name, exact: true }));
export const heading = (page: Page, name: string) => expect(page.getByRole("heading", { name, exact: true })).toBeVisible();

export async function json<T>(response: Response | APIResponse): Promise<T> {
  const url = new URL(response.url());
  const message = `${response.status()} ${url.pathname}${url.search}`;
  expect(response.ok(), response.ok() ? message : `${message}: ${(await response.text()).slice(0, 350)}`).toBe(true);
  return response.json();
}

type PathMatch = string | RegExp;
const matches = (path: PathMatch, url: string) => {
  const pathname = new URL(url).pathname;
  return typeof path === "string" ? pathname === path : path.test(pathname);
};

/** Waits for a response without touching its body; safe for responses followed by a full navigation. */
export function responseFor(page: Page, path: PathMatch, method = "GET", accept: (request: Request) => boolean = () => true) {
  return page.waitForResponse(
    (r) => matches(path, r.url()) && r.request().method() === method && accept(r.request()), { timeout: 45_000 });
}

/** Waits for a response and reads its JSON immediately, before any later navigation can discard the body. */
export function jsonFor<T>(page: Page, path: PathMatch, method = "GET", accept?: (request: Request) => boolean) {
  return responseFor(page, path, method, accept).then((response) => json<T>(response));
}

/** For in-page (non-navigating) form submits only; see login() for the navigating case. */
export async function submit<T>(page: Page, path: PathMatch, click: Locator, method = "POST") {
  const [body] = await Promise.all([jsonFor<T>(page, path, method), click.click()]);
  return body;
}

const inFlight = new WeakMap<Page, Set<Request>>();

/** Records every request the page starts until it finishes or fails. Installed by watchPage(). */
export function trackRequests(page: Page) {
  if (inFlight.has(page)) return;
  const pending = new Set<Request>();
  inFlight.set(page, pending);
  page.on("request", (request) => pending.add(request));
  page.on("requestfinished", (request) => pending.delete(request));
  page.on("requestfailed", (request) => pending.delete(request));
}

/**
 * Waits until the current document has loaded and has had no request in flight for a short quiet
 * window, so the next navigation cannot discard a response someone is still waiting on. Fails
 * (rather than navigating anyway) if requests are still open after the timeout.
 */
export async function settle(page: Page, { quietMs = 500, timeout = 30_000 } = {}) {
  const pending = inFlight.get(page);
  if (!pending) throw new Error("settle() needs request tracking; call watchPage(page) or trackRequests(page) first.");
  await page.waitForLoadState("load");
  const deadline = Date.now() + timeout;
  let quietSince = 0;
  for (;;) {
    const now = Date.now();
    if (pending.size > 0) quietSince = 0;
    else if (!quietSince) quietSince = now;
    else if (now - quietSince >= quietMs) return;
    if (now > deadline) {
      const open = [...pending].map((r) => `${r.method()} ${new URL(r.url()).pathname}`).join(", ");
      throw new Error(`Page did not settle within ${timeout} ms before navigating; requests still in flight: ${open}`);
    }
    await page.waitForTimeout(50);
  }
}

export async function visit(page: Page, path: string, endpoints: string[] = [], destination = path) {
  await settle(page);
  // Only requests issued after the final destination commits belong to the target document.
  // Streaming redirects (e.g. /companies -> /settings/lookups or /users -> /settings/lookups?section=users)
  // emit an intermediate framenavigated before landing on destination; waiting for destination
  // avoids reading response bodies from the discarded intermediate document.
  const targetUrl = new URL(destination, page.url());
  let committed = false;
  const fresh = new WeakSet<Request>();
  const onNavigated = (frame: Frame) => {
    if (frame !== page.mainFrame()) return;
    const current = new URL(frame.url());
    if (current.pathname === targetUrl.pathname && current.search === targetUrl.search) {
      committed = true;
    }
  };
  const onRequest = (request: Request) => { if (committed) fresh.add(request); };
  page.on("framenavigated", onNavigated);
  page.on("request", onRequest);
  let document: Response | null;
  try {
    // Each body is read as soon as its response arrives, while this document is still current.
    const bodies = ["/api/auth/me", ...endpoints].map((url) => jsonFor(page, url, "GET", (r) => fresh.has(r)));
    [document] = await Promise.all([page.goto(path), ...bodies]);
  } finally {
    page.off("framenavigated", onNavigated);
    page.off("request", onRequest);
  }
  expect(document?.ok(), `Document ${path}`).toBe(true);
  await expect(page).toHaveURL(targetUrl.href);
  await english(page);
}

async function english(page: Page) {
  await expect(page.getByRole("button", { name: /^(Logout|تسجيل الخروج)$/ })).toBeVisible();
  const en = button(page, "EN");
  await expect(en).toBeVisible();
  if (await en.getAttribute("aria-pressed") !== "true") await en.click();
  await expect(en).toHaveAttribute("aria-pressed", "true");
}

export async function login(page: Page, credentials: Credentials, role: Role) {
  await page.goto("/login");
  const form = page.locator("form");
  await field(form, "Username").fill(credentials.username);
  await field(form, "Password").fill(credentials.password);
  // On success the login page calls window.location.assign("/"), which discards this response's
  // body, so only its status is checked. Never echo credentials in a failed assertion.
  const [response] = await Promise.all([responseFor(page, "/api/auth/login", "POST"), form.locator("button[type=submit]").click()]);
  expect(response.ok(), `Login failed for ${role}: HTTP ${response.status()}`).toBe(true);
  await page.waitForURL((url) => url.pathname === "/", { waitUntil: "load" });
  await expect(page.getByRole("button", { name: /^(Logout|تسجيل الخروج)$/ })).toBeVisible();
  await settle(page);
  // Session details come from a separate API request, not from the navigated-away login response.
  const me = await json<{ role: Role; companyScopeId: string | null }>(await page.request.get("/api/auth/me"));
  expect(me.role).toBe(role);
  return me;
}

export async function logout(page: Page) {
  const [response] = await Promise.all([
    responseFor(page, "/api/auth/logout", "POST"),
    page.getByRole("button", { name: /^(Logout|تسجيل الخروج)$/ }).click(),
  ]);
  expect(response.ok()).toBe(true);
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);
}

export async function post<T>(page: Page, path: string, data: object) {
  return json<T>(await page.request.post(path, { data, headers: { Origin: new URL(page.url()).origin } }));
}

export async function denied(page: Page, path: string, method: "GET" | "POST" = "GET") {
  const response = await page.request.fetch(path, { method, maxRedirects: 0 });
  expect(response.status(), `${method} ${path} should be forbidden`).toBe(403);
}

export async function blockedPage(page: Page, path: string) {
  const redirect = await page.request.get(path, { maxRedirects: 0 });
  expect(redirect.status(), `${path} should redirect to dashboard`).toBe(307);
  const location = redirect.headers().location;
  expect(new URL(location, page.url()).pathname).toBe("/");
  const response = await page.goto(path);
  expect(response?.ok()).toBe(true);
  await expect(page).toHaveURL(/\/$/);
}

export async function chooseFirst(select: Locator) {
  const option = select.locator('option[value]:not([value=""]):not(:disabled)').filter({ hasNotText: /\(inactive\)/i }).first();
  await expect(option, "An active seeded lookup option is required").toBeAttached();
  const value = await option.getAttribute("value");
  if (!value) throw new Error("Lookup option has no value");
  await select.selectOption(value);
}

export async function verifyImage(page: Page, path: string) {
  const url = new URL(path, page.url());
  expect(url.origin).toBe(new URL(page.url()).origin);
  expect(url.pathname).toMatch(/^\/api\/uploads\/.+/);
  url.searchParams.set("smoke", Date.now().toString());
  const [response, dimensions] = await Promise.all([
    page.waitForResponse((r) => r.url() === url.href, { timeout: 45_000 }),
    page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return { width: image.naturalWidth, height: image.naturalHeight };
    }, url.href),
  ]);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toMatch(/^image\//);
  expect(dimensions.width).toBeGreaterThan(0);
  expect(dimensions.height).toBeGreaterThan(0);
}

export function watchPage(page: Page) {
  trackRequests(page);
  const errors: string[] = [];
  page.on("response", (response) => {
    if (response.status() >= 500) errors.push(`HTTP ${response.status()} ${response.request().method()} ${response.url()}`);
  });
  page.on("pageerror", (error) => errors.push(`Uncaught: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const location = message.location().url;
    // AppShell checks for an existing session even on the public login page.
    if (new URL(page.url()).pathname === "/login" &&
        location === new URL("/api/auth/me", page.url()).href &&
        /^Failed to load resource: .*401\b/.test(message.text())) return;
    errors.push(`Console: ${message.text()}`);
  });
  return (soft = false) => {
    const assert = soft ? expect.soft : expect;
    assert(errors, "Browser HTTP 5xx, uncaught exceptions, or console errors").toEqual([]);
  };
}
