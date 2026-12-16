import { expect, test, type Page } from "@playwright/test";

// Fonts are bundled assets served from our own origin (CSP `default-src 'self'`) and nothing waits
// on them: `font-display: swap` shows the fallback first.
const FONT = "**/*.woff2";

// `document.fonts.check` is true for a family nobody declared, so look for the loaded face itself.
// Returns the loaded face's `font-display`, or undefined when no such face loaded.
function sansLoadedDisplay(page: Page): Promise<string | undefined> {
  return page.evaluate(async () => {
    await document.fonts.load('14px "Inter Variable"');
    await document.fonts.ready;
    return [...document.fonts].find((f) => f.family.replace(/"/g, "") === "Inter Variable" && f.status === "loaded")?.display;
  });
}

test("a first load requests nothing from another host and Inter loads", async ({ page }) => {
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "unauthenticated" } }));
  await page.route("**/api/auth/providers", (r) => r.fulfill({ json: { providers: [] } }));
  const requested: string[] = [];
  page.on("request", (req) => requested.push(req.url()));
  await page.goto("/app/");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  const origin = new URL(page.url()).origin;
  expect(await sansLoadedDisplay(page)).toBe("swap");
  expect(requested.filter((u) => /^https?:/.test(u) && new URL(u).origin !== origin)).toEqual([]);
});

test("the script-free landing loads the same font from its own origin", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Your to-do list, finally on your calendar" })).toBeVisible();
  expect(await sansLoadedDisplay(page)).toBe("swap");
});

test("the first screen renders while the font is still loading", async ({ page }) => {
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "unauthenticated" } }));
  await page.route("**/api/auth/providers", (r) => r.fulfill({ json: { providers: [] } }));
  let fontRequested = false;
  await page.route(FONT, async (route) => {
    fontRequested = true;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await route.continue();
  });
  await page.goto("/app/", { waitUntil: "commit" });
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible({ timeout: 1000 });
  // The font was asked for (and is still pending), so the check above proves nothing blocked on it.
  await expect.poll(() => fontRequested).toBe(true);
  // Let go of the pending font request before the page closes (no teardown noise).
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
