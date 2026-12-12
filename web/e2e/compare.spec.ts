import { expect, test } from "@playwright/test";
import { COMPETITORS, HEAD_TO_HEAD } from "../scripts/compare/pages.mjs";

// The compare pages (docs/specs/2026-12-05-compare-pages-design.md): static pages served without a slash redirect, one
// small script that counts the visit and carries its touch into the app (a search engine's referrer or a post's UTM
// tag), the loops played near the screen, and none of the app's bundle.

const isPageview = (path: string) => (r: { url(): string; method(): string; postDataJSON(): unknown }) =>
  r.method() === "POST" && new URL(r.url()).pathname === "/api/e" && (r.postDataJSON() as { url?: string }).url === path;

test.beforeEach(async ({ page }) => {
  // The test stands for a person: Playwright's browser says navigator.webdriver, which the tracker skips (lib/stats).
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));
});

test("/vs/ticktick counts a UTM visit and carries the tag into sign-up", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const pageview = page.waitForRequest(isPageview("/vs/ticktick?utm_source=reddit-ticktick"));
  await page.goto("/vs/ticktick?utm_source=reddit-ticktick");
  await pageview;

  await expect(page.getByRole("heading", { level: 1, name: "The open-source TickTick alternative" })).toBeVisible();
  await expect(page.getByRole("table")).toContainText("TickTick");
  await expect(page.locator('a[href^="/app/signup"]').first()).toHaveAttribute("href", "/app/signup?utm_source=reddit-ticktick");
  await expect(page.locator('a[href^="/app/demo"]').first()).not.toHaveAttribute("href", /utm_/);
  // loops.ts took over the stills, and the app's shared bundle never loads here.
  await expect(page.locator("html")).toHaveClass(/\bloops\b/);
  await expect(page.locator('link[href*="/assets/ui-"], script[src*="/assets/ui-"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a search engine's visit keeps its referrer as the touch", async ({ page }) => {
  await page.goto("/vs/todoist", { referer: "https://www.google.com/" });
  await expect(page.locator('a[href^="/app/signup"]').first()).toHaveAttribute("href", "/app/signup?ref=google.com");
});

test("/alternatives links every comparison, and each one opens", async ({ page }) => {
  await page.goto("/alternatives");
  const links = page.locator(".alt-cards a");
  await expect(links).toHaveCount(COMPETITORS.length + HEAD_TO_HEAD.length);
  for (const href of await links.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))) {
    const res = await page.goto(href);
    expect(res?.status(), href).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page).toHaveTitle(/alternative/i);
  }
});
