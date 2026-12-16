import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type Page } from "@playwright/test";

// The web app is an installable PWA (ADR 0079): `/app/` links `/app/manifest.webmanifest`, and Chromium finds nothing
// that keeps it from offering Install. The live demo (`/app/demo`, ADR 0042) is the same HTML: installing from it opens
// the app at `/app/`, never the demo.

const ME = { user: { id: "u1", email: "me@example.com", hasPassword: true, providers: [] }, workspaceId: "w1" };

/** As smoke.spec.ts: a signed-in visitor with the cached account and a sync backend that is merely unavailable. */
async function signedIn(page: Page) {
  await page.addInitScript((me) => {
    localStorage.setItem("tp.account", JSON.stringify({ userId: me.user.id, workspaceId: me.workspaceId, email: me.user.email }));
  }, ME);
  await page.route("**/api/auth/me", (r) => r.fulfill({ json: ME }));
  await page.route("**/sync/bootstrap*", (r) => r.fulfill({ status: 503, json: { error: "unavailable" } }));
}

type Icon = { src: string; sizes: string; type: string; purpose?: string };
type Manifest = Record<string, unknown> & { icons: Icon[] };

/** The manifest Chromium itself found and parsed for the page (CDP `Page.getAppManifest`). */
async function appManifest(page: Page): Promise<{ url: string; errors: unknown[]; manifest: Manifest }> {
  const cdp = await page.context().newCDPSession(page);
  const r = (await cdp.send("Page.getAppManifest")) as { url: string; errors: unknown[]; data?: string };
  expect(r.data, "no manifest found").toBeTruthy();
  return { url: r.url, errors: r.errors, manifest: JSON.parse(r.data!) as Manifest };
}

test("the app links a manifest Chromium parses with the app's fields", async ({ page }) => {
  await signedIn(page);
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();

  const { url, errors, manifest } = await appManifest(page);
  expect(new URL(url).pathname).toBe("/app/manifest.webmanifest");
  expect(errors).toEqual([]);
  expect(manifest).toMatchObject({
    id: "/app/",
    name: "todopia",
    short_name: "todopia",
    start_url: "/app/",
    scope: "/app/",
    display: "standalone",
  });
  expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(manifest.prefer_related_applications ?? false).toBe(false);
  // 192 and 512, each for `any` and for `maskable`: Chromium's install sheet, Android's launcher.
  for (const size of ["192x192", "512x512"]) {
    for (const purpose of ["any", "maskable"]) {
      expect(manifest.icons.some((i) => i.sizes === size && (i.purpose ?? "any").split(" ").includes(purpose)), `${size} ${purpose}`).toBe(true);
    }
  }
  for (const icon of manifest.icons) {
    const res = await page.request.get(new URL(icon.src, url).href);
    expect(res.status(), icon.src).toBe(200);
    expect(res.headers()["content-type"], icon.src).toBe("image/png");
  }
  const res = await page.request.get(url);
  expect(res.headers()["content-type"]).toContain("application/manifest+json");
});

// The headless shell Playwright runs by default cannot install and answers no error for any page, and a context of
// `browser.newContext()` is incognito (`in-incognito`): the check runs in the new headless Chromium (`chromium` channel,
// as reminders.spec.ts) on a persistent profile, where a page without a manifest answers `no-manifest`.
test("Chromium finds no installability error on /app/", async ({ baseURL }) => {
  const dir = await mkdtemp(join(tmpdir(), "tp-pwa-"));
  const context = await chromium.launchPersistentContext(dir, { channel: "chromium", baseURL });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await signedIn(page);
    await page.goto("/app/");
    await expect(page.locator("[data-testid=shell]")).toBeVisible();
    const cdp = await context.newCDPSession(page);
    const { installabilityErrors } = (await cdp.send("Page.getInstallabilityErrors")) as { installabilityErrors: unknown[] };
    expect(installabilityErrors).toEqual([]);
  } finally {
    await context.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("installing from the live demo opens the app, not the demo", async ({ page }) => {
  await page.goto("/app/demo");
  await expect(page.getByRole("region", { name: "Calendar" })).toBeVisible();
  const { url, manifest } = await appManifest(page);
  expect(new URL(url).pathname).toBe("/app/manifest.webmanifest");
  expect(manifest).toMatchObject({ id: "/app/", start_url: "/app/" });
});
