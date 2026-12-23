import { expect, test } from "@playwright/test";
import { GUIDES } from "../scripts/compare/guides.mjs";
import { COMPETITORS, HEAD_TO_HEAD } from "../scripts/compare/pages.mjs";

// The compare pages (docs/specs/2026-12-05-compare-pages-design.md): static pages served without a slash redirect, one
// small script that counts the visit and carries its touch into the app (a search engine's referrer or a post's UTM
// tag), the landing's live demo with the page's own tabs, and none of the app's bundle in the page itself.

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
  // The app's shared bundle never loads here: the live demo has it in its own frame.
  await expect(page.locator('link[href*="/assets/ui-"], script[src*="/assets/ui-"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the live demo is the real app, and a picked tab plays", async ({ page }) => {
  await page.goto("/vs/ticktick");
  const show = page.locator("[data-features]");
  await expect(show.locator("iframe.on")).toHaveAttribute("src", /scene=plan&/, { timeout: 15000 });
  await expect(show.frameLocator("iframe.on").getByRole("region", { name: "Calendar" })).toBeVisible();
  await show.getByRole("tab", { name: "TickTick import" }).click();
  await expect(show.locator("iframe.on")).toHaveAttribute("src", /scene=ticktick&/, { timeout: 15000 });
  await expect(show.locator('[data-caption="ticktick"]')).toBeVisible();
  // Its last tab leads back to its first: the page's own few, not the landing's nine.
  await show.getByRole("tab").last().click();
  await page.keyboard.press("ArrowRight");
  await expect(show.getByRole("tab", { name: "Plan" })).toHaveAttribute("aria-selected", "true");
});

// A page's own rule once caught the logos in the demo's tabs and pulled them over the tab before (2026-12-23).
test("the demo's tabs stand apart evenly, their icons and names alike, whichever is active", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const path of ["/", "/alternatives", ...COMPETITORS.map((c) => `/vs/${c.slug}`), ...HEAD_TO_HEAD.map((h) => `/vs/${h.slug}`), ...GUIDES.map((g) => `/guides/${g.slug}`)]) {
    await page.goto(path);
    const tabs = page.locator("[data-features] [role=tab]");
    for (let active = 0; active < (await tabs.count()); active++) {
      await tabs.nth(active).dispatchEvent("click");
      await expect(tabs.nth(active)).toHaveAttribute("aria-selected", "true");
      const row = await tabs.evaluateAll((els) =>
        els.map((el) => {
          const box = el.getBoundingClientRect();
          const icon = el.querySelector("svg")!.getBoundingClientRect();
          const text = document.createRange();
          text.selectNodeContents(el.lastChild!);
          const name = text.getBoundingClientRect();
          return { left: box.left, right: box.right, before: icon.left - box.left, between: name.left - icon.right, after: box.right - name.right };
        }),
      );
      const where = `${path}, tab ${active}`;
      const gaps = row.slice(1).map((t, i) => t.left - row[i]!.right);
      expect(Math.min(...gaps), where).toBeGreaterThanOrEqual(0);
      for (const values of [gaps, row.map((t) => t.before), row.map((t) => t.between), row.map((t) => t.after)]) {
        expect(Math.max(...values) - Math.min(...values), where).toBeLessThan(1);
      }
      expect(Math.min(...row.map((t) => t.before)), where).toBeGreaterThan(0);
    }
  }
});

test("the sources are folded, and a footnote opens them at its own", async ({ page }) => {
  await page.goto("/vs/sunsama");
  const third = page.locator("#src-3");
  await expect(third).toBeHidden();
  await page.getByRole("link", { name: "Source 3", exact: true }).first().click();
  await expect(third).toBeInViewport();
  await page.goto("/vs/ticktick#src-2");
  await expect(page.locator("#src-2")).toBeInViewport();
});

test("a head-to-head loads the app only once its reader nears the third option", async ({ page }) => {
  await page.clock.install();
  await page.goto("/vs/ticktick-vs-todoist", { waitUntil: "load" });
  await expect(page.locator("[data-features]")).toHaveClass(/\bauto\b/); // the script has run
  await page.clock.runFor(10_000);
  await expect(page.locator("[data-stage] iframe")).toHaveCount(0);
  await page.locator("[data-stage]").scrollIntoViewIfNeeded();
  await expect(page.locator("[data-stage] iframe.on")).toBeAttached({ timeout: 15000 });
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

test("a guide opens, and shows the Lifetime price the server charges", async ({ page }) => {
  await page.route("**/api/billing/offer", (r) => r.fulfill({ json: { lifetime: { open: true, price: 69, next: 79, left: 25, founders: 50 }, currency: "USD" } }));
  for (const g of GUIDES) {
    await page.goto(`/guides/${g.slug}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(g.h1.join(" "));
    await expect(page).toHaveTitle(g.title);
    for (const price of await page.locator('[data-founding="price"]').all()) await expect(price).toHaveText("$69");
    await expect(page.locator('link[href*="/assets/ui-"], script[src*="/assets/ui-"]')).toHaveCount(0);
  }
});

test("a guide without Lifetime on sale names only the year", async ({ page }) => {
  await page.route("**/api/billing/offer", (r) => r.fulfill({ json: { lifetime: { open: false, price: 149, next: null, left: 0, founders: 500 }, currency: "USD" } }));
  await page.goto("/guides/ticktick-pricing");
  await expect(page.getByRole("row", { name: "todopia Lifetime" })).toBeHidden();
  await expect(page.getByRole("row", { name: /^todopia, one year at a time/ })).toBeVisible();
});
