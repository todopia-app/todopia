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
  // The base manifest or, once the app has mounted, its icon's own (ADR 0079): the same app either way.
  expect(new URL(url).pathname).toMatch(/^\/app\/manifest(-[a-z]+(-[a-z]+)?)?\.webmanifest$/);
  expect(errors).toEqual([]);
  expect(manifest).toMatchObject({
    id: "/app/",
    name: "todopia",
    short_name: "todopia",
    start_url: "/app/",
    scope: "/app/",
    display: "standalone",
    // The installed window's title bar is the app's own top bar (ADR 0079); `display` stays the fallback.
    display_override: ["window-controls-overlay"],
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
  // The base manifest or, once the app has mounted, its icon's own (ADR 0079): the same app either way.
  expect(new URL(url).pathname).toMatch(/^\/app\/manifest(-[a-z]+(-[a-z]+)?)?\.webmanifest$/);
  expect(manifest).toMatchObject({ id: "/app/", start_url: "/app/" });
});

/** The page's `<meta name="theme-color">` and the shell's background, the top bar's colour. */
const colours = (page: Page) =>
  page.evaluate(() => ({
    meta: document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content ?? "",
    bar: getComputedStyle(document.querySelector("[data-testid=shell]")!).backgroundColor,
  }));

test("the title bar takes the top bar's colour and follows the theme", async ({ page }) => {
  await page.goto("/app/demo#theme=light");
  await expect(page.getByRole("region", { name: "Calendar" })).toBeVisible();
  await expect.poll(async () => { const c = await colours(page); return c.meta !== "" && c.meta === c.bar; }).toBe(true);
  const light = (await colours(page)).meta;
  await page.evaluate(() => (location.hash = "#theme=dark"));
  await expect.poll(async () => { const c = await colours(page); return c.meta === c.bar && c.meta !== light; }).toBe(true);
});

// The overlay's own rules, read from the page's sheets: CDP cannot emulate `display-mode: window-controls-overlay`, and
// only an installed window matches it (checked by hand in Chromium on macOS, ADR 0079).
test("the top bar is the window's title bar only in the Window Controls Overlay", async ({ page }) => {
  await page.goto("/app/demo");
  await expect(page.getByRole("region", { name: "Calendar" })).toBeVisible();
  const found = await page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>("[data-testid=shell] > header")!;
    const button = bar.querySelector("button")!;
    const style = getComputedStyle(bar).getPropertyValue("-webkit-app-region");
    const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
    const overlay = rules.filter((r): r is CSSMediaRule => r instanceof CSSMediaRule && r.conditionText.includes("window-controls-overlay"));
    const inner = overlay.flatMap((m) => [...m.cssRules]).filter((r): r is CSSStyleRule => r instanceof CSSStyleRule);
    const region = (el: Element) => inner.filter((r) => el.matches(r.selectorText)).map((r) => r.style.getPropertyValue("-webkit-app-region")).filter(Boolean);
    return { outside: style, bar: region(bar), button: region(button), padded: inner.some((r) => bar.matches(r.selectorText) && r.style.paddingLeft.includes("titlebar-area-x")) };
  });
  // Outside the overlay (a tab, a standalone window) nothing changes.
  expect(found.outside).toBe("none");
  // Inside it the bar keeps clear of the window's controls, its empty space drags the window, its controls stay clickable.
  expect(found).toMatchObject({ bar: ["drag"], button: ["no-drag"], padded: true });
});

// app-region is inherited and Chrome ignores pointer-events for it: a descendant of the bar drawn outside the bar (the
// mascot's fixed scrim covers the window) would make the whole window a drag handle that swallows every click
// (2026-12-16). Each such descendant must opt out with no-drag.
test("nothing of the top bar drawn outside it drags the window in the overlay", async ({ page }) => {
  await page.goto("/app/demo");
  await expect(page.getByRole("region", { name: "Calendar" })).toBeVisible();
  const draggingOutside = await page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>("[data-testid=shell] > header")!;
    const b = bar.getBoundingClientRect();
    // AppMascot's scrim (a fixed layer over the window) renders only with WebGL, which a headless run lacks: a stand-in
    // in the mascot's slot, where the scrim lives.
    const slot = bar.querySelector(".wordmark")!.firstElementChild ?? bar.querySelector(".wordmark")!;
    const scrim = document.createElement("div");
    scrim.className = "scrim";
    scrim.style.cssText = "position: fixed; inset: 0; pointer-events: none";
    slot.append(scrim);
    const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
    const overlay = rules.filter((r): r is CSSMediaRule => r instanceof CSSMediaRule && r.conditionText.includes("window-controls-overlay"));
    const inner = overlay.flatMap((m) => [...m.cssRules]).filter((r): r is CSSStyleRule => r instanceof CSSStyleRule);
    const noDrag = (el: Element) => inner.some((r) => r.style.getPropertyValue("-webkit-app-region") === "no-drag" && el.matches(r.selectorText));
    // Inherited: an element drags unless it or an ancestor inside the bar opts out.
    const drags = (el: Element | null): boolean => !el || el === bar ? true : !noDrag(el) && drags(el.parentElement);
    return [...bar.querySelectorAll("*")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (r.top < b.top - 1 || r.bottom > b.bottom + 1 || r.left < b.left - 1 || r.right > b.right + 1);
      })
      .filter((el) => drags(el))
      .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}`);
  });
  expect(draggingOutside).toEqual([]);
});

test("the app links the remembered icon's manifest at boot, then the icon it wears once that has settled", async ({ page }) => {
  await signedIn(page);
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("seeded")) localStorage.setItem("tp.appIcon", "plastic-sakura");
    sessionStorage.setItem("seeded", "1");
  });
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  // The boot script linked the remembered icon's manifest before the first paint: Chromium read that one.
  expect(new URL((await appManifest(page)).url).pathname).toBe("/app/manifest-plastic-sakura.webmanifest");
  const linked = () => page.evaluate(() => [document.querySelector("link[rel=manifest]")?.getAttribute("href"), localStorage.getItem("tp.appIcon")]);
  // The account wears Plastic Default (the defaults): offered to the installed app only after the icon has settled.
  expect(await linked()).toEqual(["/app/manifest-plastic-sakura.webmanifest", "plastic-sakura"]);
  await expect.poll(linked, { timeout: 10_000 }).toEqual(["/app/manifest-plastic-default.webmanifest", "plastic-default"]);
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  expect(new URL((await appManifest(page)).url).pathname).toBe("/app/manifest-plastic-default.webmanifest");
});
