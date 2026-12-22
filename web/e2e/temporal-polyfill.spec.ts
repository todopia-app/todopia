import { expect, test, type Page } from "@playwright/test";

// The Temporal polyfill is a separate chunk that `src/app/main.ts` imports only where
// `globalThis.Temporal` is missing (spec M3a §7). Playwright's browsers ship Temporal, so the
// polyfill path is pinned here by deleting the global before the page's scripts run.
async function openSignedOut(page: Page): Promise<string[]> {
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "unauthenticated" } }));
  await page.route("**/api/auth/providers", (r) => r.fulfill({ json: { providers: [] } }));
  const chunks: string[] = [];
  page.on("request", (req) => {
    if (/\/assets\/temporal-[^/]*\.js$/.test(new URL(req.url()).pathname)) chunks.push(req.url());
  });
  await page.goto("/app/");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  return chunks;
}

test("without Temporal the polyfill chunk loads and the app mounts", async ({ page }) => {
  await page.addInitScript(() => {
    delete (globalThis as { Temporal?: unknown }).Temporal;
  });
  const chunks = await openSignedOut(page);
  expect(chunks).toHaveLength(1);
  expect(await page.evaluate(() => typeof (globalThis as { Temporal?: unknown }).Temporal)).toBe("object");
});

test("with Temporal the polyfill chunk is never requested", async ({ page }) => {
  expect(await openSignedOut(page)).toEqual([]);
});
