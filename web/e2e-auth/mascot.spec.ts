import { expect, test, type Page } from "@playwright/test";
import { modKey, signedInPage } from "./session";
import { CHROMIUM_ARGS } from "../test/chromium-args";

// The top bar's 3D mascot on the real app (spec 2026-11-30-app-mascot-design): it replaces the logo once its lazy
// chunk is in; ⌘K "Mascot: off" puts the plain logo back, for good across a reload; Settings → Appearance turns it on
// again; a long press lifts it into the big mode, and on a phone the big mode fits the screen and a press shows no
// context menu. Runs in Chromium (`auth`) and WebKit (`auth-webkit`).

// The app keeps its logo on a software WebGL (headless Chromium's SwiftShader): this file's Chromium draws on the Mac's
// GPU (Metal), as a person's browser does; WebKit already does. Without a GPU the mascot specs are skipped.
test.use({
  launchOptions: [
    async ({ browserName }, use) => {
      await use(browserName === "chromium" ? { args: [...CHROMIUM_ARGS, ...(process.platform === "darwin" ? ["--use-angle=metal"] : [])] } : {});
    },
    { scope: "worker" },
  ],
});
test.beforeEach(async ({ browser }) => {
  const page = await browser.newPage();
  const software = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    return /swiftshader|llvmpipe|software|basic render/i.test(info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "");
  });
  await page.close();
  test.skip(software, "no GPU here: the app keeps its logo on a software WebGL");
});

const stage = (page: Page) => page.locator("[data-mascot-stage]");
const logo = (page: Page) => page.locator(".mascot-slot [data-mascot-logo]");
/** The engine is mounted and drew its first frame: only then does a long press lift it. */
const ready = (page: Page) => expect(page.locator("[data-mascot-stage].ready")).toBeAttached({ timeout: 15_000 });

async function runCommand(page: Page, title: string): Promise<void> {
  await page.keyboard.press(`${await modKey(page)}+k`);
  const field = page.getByRole("combobox", { name: "Search or run a command" });
  await expect(field).toBeFocused();
  await field.fill(title);
  await expect(page.getByRole("option", { name: new RegExp(title) })).toBeVisible();
  await page.keyboard.press("Enter");
}

async function longPress(page: Page): Promise<void> {
  const box = (await stage(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
}

test("⌘K Mascot: off shows the logo across a reload; Settings → Appearance turns it back on", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await expect(stage(page)).toBeAttached({ timeout: 15_000 });
  await runCommand(page, "Mascot: off");
  await expect(stage(page)).toHaveCount(0);
  await expect(logo(page)).toBeVisible();
  await expect(page.locator("[data-sync]")).toHaveAttribute("data-pending", "0");
  await page.reload();
  await expect(page.getByTestId("shell")).toBeVisible();
  await page.waitForTimeout(2500); // past the idle load the mascot would take
  await expect(stage(page)).toHaveCount(0);

  await page.goto("/app/settings");
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page.getByRole("switch", { name: /^Mascot(?! sounds)/ }).click();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(stage(page)).toBeAttached({ timeout: 15_000 });
});

test("a long press lifts the mascot into the big mode; Esc brings it home", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await ready(page);
  await longPress(page);
  await expect(stage(page)).toHaveClass(/\bopen\b/);
  await page.keyboard.press("Escape");
  await expect(stage(page)).not.toHaveClass(/\bopen\b/);
  await expect.poll(() => stage(page).evaluate((el) => el.style.width)).toBe("46px");
});

test("on a phone a touch long press opens a fitted big mode and no context menu", async ({ browser }) => {
  const { page } = await signedInPage(browser, { context: { viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: browser.browserType().name() !== "firefox" } });
  await ready(page);
  const prevented = await stage(page).evaluate(async (el) => {
    const r = el.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerId: 7, isPrimary: true, pointerType: "touch" };
    el.dispatchEvent(new PointerEvent("pointerdown", at));
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    el.dispatchEvent(menu);
    await new Promise((res) => setTimeout(res, 600));
    window.dispatchEvent(new PointerEvent("pointerup", at));
    return menu.defaultPrevented;
  });
  expect(prevented).toBe(true);
  await expect(stage(page)).toHaveClass(/\bopen\b/);
  // The whole canvas is 1.8 × the frame, and the frame is at most 375 − 48 px wide.
  const side = await stage(page).evaluate((el) => parseFloat(el.style.width) / 1.8);
  expect(side).toBeLessThanOrEqual(375 - 48);
  // Nothing leaves on touch: a touch far away does not close it, a tap outside the zone does.
  await page.waitForTimeout(800);
  await expect(stage(page)).toHaveClass(/\bopen\b/);
  await page.locator("[data-mascot-scrim]").dispatchEvent("pointerdown", { clientX: 370, clientY: 660, pointerType: "touch" });
  await expect(stage(page)).not.toHaveClass(/\bopen\b/);
});
