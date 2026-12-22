import { expect, type Page, test } from "@playwright/test";
import { drawn, sped } from "./clock";
import { seasonOf } from "../src/landing/season";
import { THEMES } from "../src/lib/ui/themes/catalog";
import { ladderState } from "../src/landing/founding-ladder";
import { softwareWebGL } from "../test/webgl";

// The landing's hero mascot and its demo draw in WebGL: on headless Chromium's software rasterizer (SwiftShader) two 3D
// scenes under make check's parallel load starved the page (30 s pointer moves, a demo that never painted). This file's
// Chromium draws on the Mac's GPU (Metal), as a visitor's browser does.
test.use({
  launchOptions: [
    async ({ browserName }, use) => {
      await use(browserName === "chromium" && process.platform === "darwin" ? { args: ["--use-angle=metal"] } : {});
    },
    { scope: "worker" },
  ],
});
// Without a GPU (a hosted CI runner, ADR 0066) the file is skipped: its 3D scenes on a software WebGL starve the page, and
// the maintainer's Mac runs it.
test.beforeAll(async ({ browser }) => {
  test.skip(await softwareWebGL(browser), "no GPU here: the landing's 3D scenes need one");
});

// The landing (docs/specs/2026-11-24-landing-design.md, live demo ADR 0042 + lazy 3D hero mascot):
// the real app framed in the hero, every theme a link into the frame's hash, and a lazy-loaded
// Three.js mascot above the headline isolated from the app bundle.

/** The page has come to rest: it glides to the demo by itself (`src/landing/settle.ts`). */
const atRest = (page: Page) =>
  expect
    .poll(() => page.evaluate(async () => {
      const y = window.scrollY;
      await new Promise((done) => setTimeout(done, 400));
      return window.scrollY === y;
    }))
    .toBe(true);

test("the landing frames the live demo and lazily mounts the 3D hero mascot", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Plan your life on a calendar" })).toBeVisible();
  const frame = page.locator('iframe[name="demo"]');
  await expect(frame).toBeVisible();
  await expect(frame).toHaveAttribute("src", /^\/app\/demo#scene=plan&theme=/);
  await expect(page.frameLocator('iframe[name="demo"]').getByRole("region", { name: "Calendar" })).toBeVisible();

  // Only the lightweight landing loader script is in the HTML (beside the structured data, which never runs); the
  // app's `ui` bundle is never loaded on `/`.
  await expect(page.locator('script:not([type="application/ld+json"])')).toHaveCount(1);
  await expect(page.locator('link[href*="/assets/ui-"]')).toHaveCount(0);

  // The hero mascot is visible immediately (static fallback) and upgrades lazily to the interactive 3D canvas.
  const mascot = page.locator("[data-hero-mascot]");
  await expect(mascot).toBeVisible();
  await expect(mascot).toHaveClass(/is-ready/, { timeout: 10000 });
  await expect(mascot.locator("canvas.hero-mascot-canvas")).toBeVisible();
  // The hero keeps the Classic lighting; Soft is the app's top-bar default only (owner 2026-11-30).
  await expect(mascot).toHaveAttribute("data-mascot-lighting", "classic");

  // Hovering empty space inside the wide mascot container shows the default cursor and ignores clicks.
  const box = (await mascot.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.08, box.y + box.height * 0.5);
  await expect(mascot).not.toHaveClass(/is-over-mascot/);
  await expect(mascot).not.toHaveClass(/is-over-prop/);
  expect(await mascot.evaluate((el) => getComputedStyle(el).cursor)).toBe("default");
  await page.mouse.down();
  await expect(mascot).not.toHaveClass(/is-grabbing/);
  await page.mouse.up();

  // Hovering the mascot body itself switches to grab cursor and activates drag/click normally.
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await expect(mascot).toHaveClass(/is-over-mascot/);
  expect(await mascot.evaluate((el) => getComputedStyle(el).cursor)).toBe("grab");

  // Clicking and keyboard-activating the mascot runs without runtime errors.
  await mascot.click();
  await mascot.focus();
  await page.keyboard.press("Space");
  expect(errors).toEqual([]);
});

test("OLED mascot activates on swatch click and handles hover, Overclock clicks, and drag-spin", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto("/");
  const mascot = page.locator("[data-hero-mascot]");
  await expect(mascot).toHaveClass(/is-ready/, { timeout: 10000 });
  const demo = page.frameLocator('iframe[name="demo"]');
  await expect(demo.getByRole("region", { name: "Calendar" })).toBeVisible();

  await page.getByRole("link", { name: "OLED", exact: true }).click();
  await expect(demo.locator("html")).toHaveAttribute("data-theme", "oled");
  await mascot.scrollIntoViewIfNeeded();

  const box = (await mascot.boundingBox())!;
  // Hover sweep across the curved OLED pixel matrix
  await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.38);
  await page.mouse.move(box.x + box.width * 0.58, box.y + box.height * 0.62, { steps: 6 });

  // 8 rapid clicks across different spots on the mascot body to paint pixels, trigger RGB glitches, and reach Overclock
  const offsets: Array<[number, number]> = [
    [0.44, 0.38],
    [0.56, 0.38],
    [0.44, 0.66],
    [0.56, 0.66],
    [0.43, 0.52],
    [0.57, 0.52],
    [0.5, 0.7],
    [0.5, 0.34],
  ];
  for (const [fx, fy] of offsets) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await drawn(page, 2);
  }

  // Drag-spin from mascot center to trigger RGB light streaks and magnetic subpixel scatter
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.42, { steps: 8 });
  await page.mouse.up();
  await drawn(page, 11);

  expect(errors).toEqual([]);
});

test("Paper mascot activates on swatch click and handles pen hover, glasses glint, ink marks, Eureka airplanes, bookmark page turn, and drag-spin", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto("/");
  const mascot = page.locator("[data-hero-mascot]");
  await expect(mascot).toHaveClass(/is-ready/, { timeout: 10000 });
  const demo = page.frameLocator('iframe[name="demo"]');
  await expect(demo.getByRole("region", { name: "Calendar" })).toBeVisible();

  await page.getByRole("link", { name: "Paper", exact: true }).click();
  await expect(demo.locator("html")).toHaveAttribute("data-theme", "paper");
  await mascot.scrollIntoViewIfNeeded();

  const box = (await mascot.boundingBox())!;
  // Sweep across the ruled page so the cursor-guided fountain pen tracks the surface
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.34);
  await page.mouse.move(box.x + box.width * 0.72, box.y + box.height * 0.68, { steps: 6 });

  // Click the brass reading glasses in the upper-center zone (triggers glasses push-up & golden glint)
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.44);
  await drawn(page, 3);

  // 7 rapid page clicks on the mascot body to paint blots/checkmarks/stars/wax seals and trigger the Eureka paper-airplane flock
  const spots: Array<[number, number]> = [
    [0.44, 0.4],
    [0.56, 0.4],
    [0.44, 0.66],
    [0.56, 0.64],
    [0.43, 0.54],
    [0.57, 0.52],
    [0.48, 0.7],
  ];
  for (const [fx, fy] of spots) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await drawn(page, 2);
  }

  // Click near the bottom-right bookmark/corner to trigger a crisp 3D page-turn peel
  await page.mouse.click(box.x + box.width * 0.56, box.y + box.height * 0.74);
  await drawn(page, 5);

  // Fast drag-spin from mascot center to whip the ribbon bookmark and fling ink + folded airplane
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.82, box.y + box.height * 0.42, { steps: 8 });
  await page.mouse.up();
  await drawn(page, 11);

  expect(errors).toEqual([]);
});

test("Sakura mascot activates on swatch click and handles cursor wind, Furin chime, branch shake, Mankai Fubuki, and cyclone spin", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto("/");
  const mascot = page.locator("[data-hero-mascot]");
  await expect(mascot).toHaveClass(/is-ready/, { timeout: 10000 });
  const demo = page.frameLocator('iframe[name="demo"]');
  await expect(demo.getByRole("region", { name: "Calendar" })).toBeVisible();

  await page.getByRole("link", { name: "Sakura", exact: true }).click();
  await expect(demo.locator("html")).toHaveAttribute("data-theme", "blossom");
  await mascot.scrollIntoViewIfNeeded();

  const box = (await mascot.boundingBox())!;
  // Sweep across the mascot, Furin wind chime, and Sakura branch to stir the cursor wind field
  await page.mouse.move(box.x + box.width * 0.16, box.y + box.height * 0.28);
  await page.mouse.move(box.x + box.width * 0.88, box.y + box.height * 0.45, { steps: 8 });

  // Click directly on the Furin wind chime (top-right) and Sakura branch (top-left)
  await page.mouse.click(box.x + box.width * 0.66, box.y + box.height * 0.42);
  await drawn(page, 3);
  await page.mouse.click(box.x + box.width * 0.38, box.y + box.height * 0.24);
  await drawn(page, 3);

  // Rapid clicks on the crystal bevel to bloom 3D sakura flowers and trigger Mankai / Sakura Fubuki blizzard
  const bloomSpots: Array<[number, number]> = [
    [0.44, 0.62],
    [0.56, 0.64],
    [0.5, 0.72],
    [0.44, 0.42],
    [0.56, 0.4],
  ];
  for (const [fx, fy] of bloomSpots) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await drawn(page, 3);
  }

  // Fast drag-spin from mascot center to whip petals into a Sakura cyclone and shed blossoms
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.52);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.84, box.y + box.height * 0.42, { steps: 8 });
  await page.mouse.up();
  await drawn(page, 11);

  expect(errors).toEqual([]);
});

test("Ann mascot activates on swatch click and handles bow couture cycle, 5-step 3D makeup, Victoria's Secret angel wings, and runway spin", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto("/");
  const mascot = page.locator("[data-hero-mascot]");
  await expect(mascot).toHaveClass(/is-ready/, { timeout: 10000 });
  const demo = page.frameLocator('iframe[name="demo"]');
  await expect(demo.getByRole("region", { name: "Calendar" })).toBeVisible();

  await page.getByRole("link", { name: "Ann", exact: true }).click();
  await expect(demo.locator("html")).toHaveAttribute("data-theme", "ann");
  await mascot.scrollIntoViewIfNeeded();

  const box = (await mascot.boundingBox())!;
  // Gentle back-and-forth cheek petting sweep
  for (let i = 0; i < 6; i++) {
    const fx = i % 2 === 0 ? 0.34 : 0.66;
    await page.mouse.move(box.x + box.width * fx, box.y + box.height * 0.52, { steps: 3 });
  }

  // Click Ann's satin ribbon bow (top-right) to cycle couture bow style
  await page.mouse.click(box.x + box.width * 0.59, box.y + box.height * 0.28);
  await drawn(page, 3);

  // Apply all 5 3D makeup steps (blush, winged cat-eye eyeliner, glam lashes, glossy lips, highlighter -> White-Petal Angel Wings!)
  const makeupSpots: Array<[number, number]> = [
    [0.44, 0.58], // cheeks (Kabuki blush brush)
    [0.46, 0.46], // eyes (precision liquid eyeliner pen -> winged cat-eye)
    [0.54, 0.46], // eyes (bristled mascara wand -> eyeshadow + glam lashes)
    [0.5, 0.64], // lips (couture diagonal-cut lipstick -> glossy bow-lips)
    [0.47, 0.52], // highlighter fan brush -> White Floral-Petal Angel Wings bloom!
  ];
  for (const [fx, fy] of makeupSpots) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await drawn(page, 4);
  }

  // Click to immediately complete wings bloom & flap the white floral-petal wings in a diamond sparkle shower
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await drawn(page, 5);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await drawn(page, 5);

  // Runway drag-spin from mascot center to admire the white floral-petal wings and crystal back clasp
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.84, box.y + box.height * 0.44, { steps: 8 });
  await page.mouse.up();
  await drawn(page, 11);

  expect(errors).toEqual([]);
});

test("Olive mascot activates on swatch click and handles magnetic oil orbs, cruet pour, olive pluck, sliding glass beads, Golden Harvest overflow, and whirlpool spin", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto("/");
  const mascot = page.locator("[data-hero-mascot]");
  await expect(mascot).toHaveClass(/is-ready/, { timeout: 10000 });
  const demo = page.frameLocator('iframe[name="demo"]');
  await expect(demo.getByRole("region", { name: "Calendar" })).toBeVisible();

  await page.getByRole("link", { name: "Olive", exact: true }).click();
  await expect(demo.locator("html")).toHaveAttribute("data-theme", "olive");
  await atRest(page);
  await mascot.scrollIntoViewIfNeeded();
  await expect(mascot).toHaveAttribute("data-mascot-theme", "olive");
  await atRest(page);

  const box = (await mascot.boundingBox())!;
  // Empty area in the wide Olive canvas keeps the default cursor and does not grab the mascot. Below and right of the
  // mascot, clear of every prop: the magnetic oil orbs orbit the left side (0.14–0.2 wide at 0.85 high) and, at a real
  // frame rate (the GPU), the old spot at 0.2 was on their path. Checked before the sweep, which draws them to the pointer.
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.92);
  await expect(mascot).not.toHaveClass(/is-over-mascot/);
  await expect(mascot).not.toHaveClass(/is-over-prop/);
  await page.mouse.down();
  await expect(mascot).not.toHaveClass(/is-grabbing/);
  await page.mouse.up();

  // Sweep across the floating oil orbs, Tuscan cruet, and olive bough
  await page.mouse.move(box.x + box.width * 0.16, box.y + box.height * 0.34);
  await page.mouse.move(box.x + box.width * 0.82, box.y + box.height * 0.38, { steps: 8 });

  // Hover & click the Tuscan glass cruet (upper-left exterior prop) -> pointer cursor, pours golden oil without grabbing mascot
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.35);
  await expect(mascot).toHaveClass(/is-over-prop/);
  expect(await mascot.evaluate((el) => getComputedStyle(el).cursor)).toBe("pointer");
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.35);
  await drawn(page, 4);

  // Click hanging olives on the Mediterranean bough (upper-right) to toss olives into the open mouth
  await page.mouse.click(box.x + box.width * 0.63, box.y + box.height * 0.28);
  await drawn(page, 4);

  // Rapid clicks on the Tuscan cruet & mascot body to fill oil and trigger Golden Harvest overflow
  const spots: Array<[number, number]> = [
    [0.3, 0.35],
    [0.63, 0.28],
    [0.5, 0.52],
    [0.3, 0.35],
    [0.46, 0.58],
    [0.3, 0.35],
  ];
  for (const [fx, fy] of spots) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await drawn(page, 3);
  }

  // Fast drag-spin from mascot center to whip the internal golden oil into a sloshing whirlpool
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await expect(mascot).toHaveClass(/is-grabbing/);
  await page.mouse.move(box.x + box.width * 0.82, box.y + box.height * 0.42, { steps: 8 });
  await page.mouse.up();
  await drawn(page, 11);

  expect(errors).toEqual([]);
});

test("every theme is a link into the demo frame", async ({ page }) => {
  await page.goto("/");
  const links = page.locator('a[target="demo"]');
  await expect(links).toHaveCount(THEMES.length);
  for (const t of THEMES) {
    await expect(page.locator(`a[target="demo"][href="/app/demo#theme=${t.id}"]`)).toHaveAccessibleName(t.title);
  }
});

test("a swatch repaints the framed demo without reloading it: the visitor's task stays", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const demo = page.frameLocator('iframe[name="demo"]');
  await expect(demo.getByRole("region", { name: "Calendar" })).toBeVisible();
  const frame = page.frames().find((f) => f.url().includes("/app/demo"))!;
  await frame.evaluate(() => ((window as unknown as { marker: number }).marker = 1));
  await demo.getByRole("region", { name: "Calendar" }).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("c");
  await page.keyboard.type("Made before the swatch");
  await page.keyboard.press("Enter");
  await expect(demo.getByText("Made before the swatch").first()).toBeVisible();
  await page.getByRole("link", { name: "Paper", exact: true }).click();
  await expect(demo.locator("html")).toHaveAttribute("data-theme", "paper");
  expect(await frame.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);
  await expect(demo.getByText("Made before the swatch").first()).toBeVisible();
});

/** The framed demo is wholly in view, and the keyboard focus is in it (the demo is taken). */
async function demoTaken(page: import("@playwright/test").Page): Promise<boolean> {
  return page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[name="demo"]')!;
    const r = frame.getBoundingClientRect();
    return r.top >= -1 && r.bottom <= window.innerHeight + 1 && document.activeElement === frame;
  });
}

test("clicking a theme swatch takes the demo: fully in view, with the focus, in the theme; the hero's mascot takes it too", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const mascot = page.locator("[data-hero-mascot]");
  await expect(mascot).toHaveClass(/is-ready/, { timeout: 10000 });
  const demo = page.frameLocator('iframe[name="demo"]');
  await expect(demo.getByRole("region", { name: "Calendar" })).toBeVisible();

  const swatch = page.getByRole("link", { name: "Lavender", exact: true });
  await swatch.click();
  await expect(demo.locator("html")).toHaveAttribute("data-theme", "lavender");
  await expect.poll(() => demoTaken(page), { timeout: 5000 }).toBe(true);
  await expect(mascot).toHaveAttribute("data-mascot-theme", "lavender", { timeout: 5000 });
});

test("each theme's dot gives way to its live 3D mascot, and the link still opens the theme", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.locator(".swatches").scrollIntoViewIfNeeded();
  await expect(page.locator(".sw .sw-mascot.is-ready canvas")).toHaveCount(THEMES.length, { timeout: 20000 });
  const sakura = page.getByRole("link", { name: "Sakura", exact: true });
  await expect(sakura.locator(".sw-mascot")).toHaveAttribute("data-mascot-theme", "blossom");
  await sakura.hover();
  await expect(sakura.locator(".sw-mascot")).toHaveClass(/is-over-mascot/);
  await sakura.click();
  await expect(page.frameLocator('iframe[name="demo"]').locator("html")).toHaveAttribute("data-theme", "blossom");
});

test("in light mode the landing, framed demo, and default swatch follow the OS scheme", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");

  const demo = page.frameLocator('iframe[name="demo"]');
  await expect(demo.getByRole("region", { name: "Calendar" })).toBeVisible();
  await expect(demo.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator(".sw-light")).toHaveAttribute("aria-current", "true");
  await expect(page.locator(".sw-dark")).not.toHaveAttribute("aria-current", "true");
  await expect(page.locator(".demo-aura")).toBeHidden();
  await expect(page.locator(".demo-stars")).toBeHidden();

  const lightStyles = await page.evaluate(() => ({
    scheme: getComputedStyle(document.documentElement).colorScheme,
    bg: getComputedStyle(document.body).backgroundColor,
  }));
  expect(lightStyles.scheme).toBe("light");
  expect(lightStyles.bg).not.toBe("rgb(0, 0, 0)");

  // Switching the OS scheme live updates the page, the default swatch, and the framed demo.
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(demo.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator(".sw-dark")).toHaveAttribute("aria-current", "true");
  await expect(page.locator(".sw-light")).not.toHaveAttribute("aria-current", "true");
  await expect(page.locator(".demo-aura")).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(8, 9, 12)");
});

// The selling pass (landing spec): the promise and the one button stand in the first screen on a laptop and on a phone,
// the top bar's way in stays on screen while the page scrolls, and the doubts' answers open when asked.
for (const [device, size] of [
  ["a laptop", { width: 1280, height: 720 }],
  ["a phone", { width: 375, height: 667 }],
] as const) {
  test(`on ${device} the hero's button is in the first screen`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    const hero = page.locator("section.hero");
    await expect(hero.getByRole("link", { name: "Continue with Google" })).toBeInViewport();
    await expect(hero.getByText("Free for 14 days, no card")).toBeInViewport();
  });
}

// Owner 2026-12-20: the first screen shows the product itself, playing, and the mascot stands where its picture stood.
test("the demo plays in a laptop's first screen, and the mascot comes alive in place", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  const mascot = page.locator("[data-hero-mascot]");
  const [box, still] = [(await mascot.boundingBox())!, (await mascot.locator("img").boundingBox())!];
  // The picture is the canvas's frame (3ed507a6: the mascot at rest in the middle of a square, as `.hero-mascot-canvas`
  // draws it, taller than the box), centred on the box: off centre or not square, the live one's arrival jumps.
  expect(Math.abs(still.width - still.height)).toBeLessThanOrEqual(1);
  expect(still.height).toBeGreaterThan(box.height);
  expect(Math.abs(still.x + still.width / 2 - (box.x + box.width / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(still.y + still.height / 2 - (box.y + box.height / 2))).toBeLessThanOrEqual(1);
  await expect(page.locator("[data-features]")).toHaveClass(/\bplaying\b/, { timeout: 20000 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("the top bar's Start free stays on screen and the FAQ opens an answer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const question = page.getByText("Can I cancel Pro?");
  await question.scrollIntoViewIfNeeded();
  await expect(page.getByRole("banner").getByRole("link", { name: "Start free" })).toBeInViewport();
  const answer = page.locator("details", { has: question }).locator("p");
  await expect(answer).toBeHidden();
  await question.click();
  await expect(answer).toBeVisible();
});

/** The server's offer (ruling R1) at `founders` sold, as the ladder computes it. */
function offerAt(founders: number) {
  const s = ladderState(founders);
  return {
    lifetime: { open: !s.closed, price: s.price, next: s.next, left: s.left, founders },
    pass: { usd: 29 },
    pro: { monthly: 5.99, yearly: 48 },
    currency: "USD",
  };
}

test("the pill leads to the pricing: pay once, a year or Lifetime; with billing off the launch state stays", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // A self-hosted server has billing off and answers 404.
  const asked = page.waitForRequest("**/api/billing/offer");
  await page.route("**/api/billing/offer", (r) => r.fulfill({ status: 404, json: { error: "not_found" } }));
  await page.goto("/");
  await asked;
  const pill = page.locator(".hero").getByRole("link", { name: "Lifetime Pro $49 · 25 left" });
  await expect(pill).toHaveAttribute("href", "#pricing");
  await pill.click();

  const pricing = page.locator("#pricing");
  await expect(pricing.getByRole("heading", { level: 2, name: "Free for 14 days. Then pay once." })).toBeInViewport();
  await expect(pricing.getByRole("link", { name: "Get 1 year" })).toHaveAttribute("href", "/app/signup?plan=year-pass");
  await expect(pricing.getByRole("link", { name: "Get Lifetime" })).toHaveAttribute("href", "/app/signup?plan=lifetime");
  await expect(pricing.getByRole("link", { name: "Start free for 14 days" })).toHaveAttribute("href", "/app/signup");
  await expect(pricing.locator('[data-plan="lifetime"]')).toContainText("25 left at this price");
  await expect(pricing.locator('[data-plan="lifetime"]')).toContainText("then $59");
  await expect(pricing.getByText("30-day money back")).toHaveCount(2);
  // The two buttons stand on one line (owner 2026-12-21).
  const tops = await pricing.locator(".pay-buy").evaluateAll((all) => all.map((a) => a.getBoundingClientRect().top));
  expect(tops).toHaveLength(2);
  expect(Math.abs(tops[0]! - tops[1]!)).toBeLessThanOrEqual(1);
});

test("Lifetime fills from the server's offer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/api/billing/offer", (r) => r.fulfill({ json: offerAt(57) }));
  await page.goto("/");
  await expect(page.locator(".hero").getByRole("link", { name: "Lifetime Pro $69 · 18 left" })).toBeVisible();
  const lifetime = page.locator('#pricing [data-plan="lifetime"]');
  await expect(lifetime.locator(".pay-price")).toHaveText("$69");
  await expect(lifetime.locator(".pay-note")).toContainText("18 left at this price");
  await expect(lifetime.locator(".pay-note")).toContainText("then $79");
});

test("at the cap the next price hides; once closed Lifetime gives way and the year stands alone", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  let founders = 260;
  await page.route("**/api/billing/offer", (r) => r.fulfill({ json: offerAt(founders) }));
  await page.goto("/");
  const pricing = page.locator("#pricing");
  await expect(page.locator(".hero").getByRole("link", { name: "Lifetime Pro $149 · 240 left" })).toBeVisible();
  await expect(pricing.locator('[data-plan="lifetime"] .pay-price')).toHaveText("$149");
  await expect(pricing.locator('[data-plan="lifetime"] [data-founding-next-only]')).toBeHidden();

  founders = 500;
  await page.reload();
  await expect(page.locator(".hero .offer-pill")).toBeHidden();
  await expect(pricing.locator('[data-plan="lifetime"]')).toBeHidden();
  await expect(pricing.getByRole("link", { name: "Get 1 year" })).toBeVisible();
});

// The structured data for search engines and AI answers repeats the FAQ word for word: an answer changed on the page
// is changed there too.
test("the FAQ's structured data says what the FAQ says", async ({ page }) => {
  await page.goto("/");
  const data = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent()) ?? "{}");
  const faq = data["@graph"].find((n: { "@type": string }) => n["@type"] === "FAQPage");
  const said = faq.mainEntity.map((q: { name: string; acceptedAnswer: { text: string } }) => [q.name, q.acceptedAnswer.text]);
  const shown = await page.locator(".faq details").evaluateAll((all) =>
    all.map((d) => [d.querySelector("summary"), d.querySelector("p")].map((e) => e!.textContent!.replace(/\s+/g, " ").trim())),
  );
  expect(shown.length).toBeGreaterThan(0);
  expect(said).toEqual(shown);
});

test("a desktop visitor sees the app's picture until the app is there, never the phone's", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const shots: string[] = [];
  page.on("request", (r) => {
    if (/\/landing\/demo-\w+-phone/.test(r.url())) shots.push(r.url());
  });
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.getByRole("img", { name: /A week in todopia/ })).toBeVisible();
  await expect(page.frameLocator('iframe[name="demo"]').getByRole("region", { name: "Calendar" })).toBeVisible();
  await page.mouse.wheel(0, 4000);
  await expect(page.locator(".demo")).not.toBeInViewport();
  await drawn(page, 10);
  expect(shots).toEqual([]);
});

test("a phone gets the screenshot first, then the live app under a cover once it is nearly seen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const others: string[] = [];
  const season = `/assets/mascot-theme-${seasonOf(new Date())}-`;
  page.on("request", (r) => {
    if (r.url().includes("/assets/mascot-theme-") && !r.url().includes(season)) others.push(r.url());
  });
  // The page's own clock has no entries: kept from before it.
  await page.addInitScript(() => Object.assign(window, { entries: performance.getEntriesByType.bind(performance) }));
  await page.clock.install();
  await page.goto("/");
  const phoneShot = page.getByRole("img", { name: /A week in todopia/ });
  await expect(phoneShot).toBeVisible();
  await expect(phoneShot).toHaveAttribute("fetchpriority", "high");
  await expect(phoneShot).not.toHaveAttribute("loading", "lazy");

  // Default 3D mascot loads on mobile, and the 13 others are not background-preloaded: only the
  // season's comes, for the mascot of the pricing, which is built ahead.
  const mascot = page.locator("[data-hero-mascot]");
  await expect(mascot).toHaveClass(/is-ready/, { timeout: 10000 });
  await page.clock.runFor(5000); // on a desktop the preload begins after 1.6 s
  await drawn(page, 10);
  expect(others).toEqual([]);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBe(0);

  await page.locator(".demo").scrollIntoViewIfNeeded();
  await expect(page.locator(".demo iframe.on")).toBeVisible({ timeout: 15000 });
  await expect(page.locator(".demo iframe.on")).toHaveCSS("opacity", "1");
  // The app waited for the page: it stands on the first screen, so it would load with it.
  const late = await page.evaluate(() => {
    const { entries } = window as unknown as { entries: Performance["getEntriesByType"] };
    const [nav] = entries("navigation") as PerformanceNavigationTiming[];
    const frame = entries("resource").find((e) => (e as PerformanceResourceTiming).initiatorType === "iframe")!;
    return frame.startTime - nav!.loadEventStart;
  });
  expect(late).toBeGreaterThanOrEqual(0);
});

test("desktop loads the default 3D mascot first and background-preloads the remaining theme chunks", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const themeChunks = new Set<string>();
  page.on("request", (r) => {
    const match = /\/assets\/(mascot-theme-[a-z0-9-]+)-/.exec(r.url());
    if (match?.[1]) themeChunks.add(match[1]);
  });

  await page.goto("/");
  const mascot = page.locator("[data-hero-mascot]");
  await expect(mascot).toHaveClass(/is-ready/, { timeout: 10000 });
  await expect(mascot).toHaveAttribute("data-mascot-theme", /^(light|dark)$/);

  // Wait for background preloading to warm all 13 non-default mascot theme chunks.
  await expect.poll(() => themeChunks.size, { timeout: 10000 }).toBe(13);

  // Switching to a preloaded theme updates the mascot theme attribute without errors.
  await page.getByRole("link", { name: "Sakura", exact: true }).click();
  await expect(mascot).toHaveAttribute("data-mascot-theme", "blossom", { timeout: 5000 });
});

test("the theme tiles show on a phone only, in place of the swatches; a tile opens the demo page in its theme", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator(".swatches")).toBeVisible();
  await expect(page.locator("#themes")).toBeHidden();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator(".swatches")).toBeHidden();
  await expect(page.locator("#themes")).toBeVisible();
  const tile = page.getByRole("link", { name: "Try Christmas in the demo" });
  await tile.scrollIntoViewIfNeeded();
  await tile.click();
  await expect(page).toHaveURL(/\/app\/demo#theme=christmas$/);
});

test("the demo's tabs: the live app plays the picked one and goes on from it, and a press in the app makes it the visitor's at once", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const features = page.locator("[data-features]");
  const tab = (name: string) => features.getByRole("tab", { name, exact: true });
  const stage = features.locator("[data-stage]");
  await expect(features.getByRole("tab")).toHaveText(["Plan", "Goals", "Shortcuts", "Covers", "Weather", "Tasks", "Google Calendar", "TickTick import", "Todoist import"]);
  await stage.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));

  // A picked tab brings the whole window into view, its tabs with it, and lights it until Esc.
  await page.evaluate(() => window.scrollBy({ top: -300, behavior: "instant" }));
  await tab("Goals").click();
  await expect(stage).toBeInViewport({ ratio: 1 });
  await expect(tab("Goals")).toBeInViewport({ ratio: 1 });
  await expect(features.locator(".demo")).toHaveClass(/\blit\b/);
  await expect(tab("Goals")).toHaveAttribute("aria-selected", "true");
  await expect(features.locator("[data-caption]:visible")).toHaveCount(1);
  await expect(features.locator("[data-caption=goals]")).toBeVisible();
  // Its tab fills as when the show goes on by itself.
  await expect.poll(() => tab("Goals").evaluate((el) => el.getAnimations({ subtree: true }).some((a) => a instanceof CSSAnimation && a.playState === "running")), { timeout: 15000 }).toBe(true);
  // One step of it is lit, and the light goes on with the scene.
  await sped(page, features.locator("[data-caption=goals] .now").filter({ hasText: /^Reach a milestone\.$/ }));
  const app = stage.frameLocator("iframe.on");
  await expect(app.getByRole("heading", { name: "Read 24 books" })).toBeVisible();

  // The arrows stay the tabs', although the scene's typing takes the focus.
  await page.keyboard.press("ArrowLeft");
  await expect(tab("Plan")).toHaveAttribute("aria-selected", "true");
  await expect(tab("Plan")).toBeFocused();
  await expect(stage.locator("iframe.on")).toHaveAttribute("src", /scene=plan&/, { timeout: 15000 });
  await expect(app.locator(".scene-cursor")).toBeAttached({ timeout: 15000 });

  // The press that takes the app is also the app's own, with the scene before it still fading out: it opens the goal.
  await app.getByText("Read 24 books").first().click({ delay: 70 });
  await expect(features.locator(".demo")).toHaveClass(/\bengaged\b/);
  // What is under it says so, with the way to keep it.
  const yours = features.locator("[data-caption=yours]");
  await expect(yours).toBeInViewport({ ratio: 1 });
  const start = yours.getByRole("link", { name: "Start free" });
  await expect(start).toHaveAttribute("href", /^\/app\/signup/);
  // It asks again, gently and once, after the third press.
  await expect(start).not.toHaveClass(/\bglow\b/);
  for (let i = 0; i < 2; i++) await app.locator('[aria-labelledby="goal-page-title"]').click({ position: { x: 400, y: 120 } });
  await expect(start).toHaveClass(/\bglow\b/);
  // Whole again for the visitor, whatever the camera was close to.
  const fits = () => stage.evaluate((el) => Math.round(el.querySelector("iframe.on")!.getBoundingClientRect().width - el.getBoundingClientRect().width));
  await expect.poll(async () => Math.abs(await fits())).toBeLessThanOrEqual(3);
  await expect(app.locator(".scene-cursor")).toHaveCount(0);
  await expect(app.getByRole("heading", { name: "Read 24 books" })).toBeVisible();
  await expect(tab("Plan")).toHaveAttribute("aria-selected", "true");

  // The scenes after a theme's swatch play in it.
  await page.getByRole("link", { name: "Forest", exact: true }).click();
  await expect(app.locator("html")).toHaveAttribute("data-theme", "forest");
  await tab("Covers").click();
  await expect(stage.locator("iframe.on")).toHaveAttribute("src", /scene=covers&theme=forest(&|$)/, { timeout: 15000 });
  await expect(page.locator("#assistant").getByRole("link", { name: "Connect your AI in a minute" })).toHaveAttribute("href", "/ai");
});

test("the demo's tabs go on by themselves on the screen, never scroll the page, and stand still with reduced motion", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const tab = (name: string) => page.locator("[data-features]").getByRole("tab", { name, exact: true });
  const centre = () => page.locator("[data-stage]").evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(tab("Plan")).toHaveAttribute("aria-selected", "true");
  await centre();
  // A pointer that only rests on the window holds nothing.
  await page.mouse.move(720, 450);
  await expect(page.locator("[data-features]")).toHaveClass(/\bplaying\b/, { timeout: 15000 });
  await atRest(page);
  const y = await page.evaluate(() => window.scrollY);
  await sped(page, page.locator('[data-features] [role=tab][aria-selected=true]').filter({ hasText: /^Goals$/ }));
  expect(await page.evaluate(() => window.scrollY)).toBe(y);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await centre();
  await expect(page.locator("[data-stage] iframe.on")).toBeAttached({ timeout: 15000 });
  await page.clock.runFor(6000); // long enough for a scene to have begun
  await expect(page.locator("[data-features]")).not.toHaveClass(/\bplaying\b/);
  await expect(tab("Plan")).toHaveAttribute("aria-selected", "true");
});

// Owner 2026-12-19: the page wears the theme the visitor picked (`src/landing/wear.ts`), until the next visit.
test("a swatch dresses the page: the mark, the tab's icon and the accents; Dark gives todopia's own back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const mark = page.getByRole("banner").locator(".brand img");
  const icon = page.locator('link[rel="icon"]');
  const accent = () => page.locator(".swatches-head .eyebrow").evaluate((el) => getComputedStyle(el).color);
  const own = { mark: await mark.getAttribute("src"), icon: await icon.getAttribute("href"), accent: await accent() };

  await page.getByRole("link", { name: "Sakura", exact: true }).click();
  await expect(mark).toHaveAttribute("src", /sakura/);
  await expect(icon).toHaveAttribute("href", /sakura/);
  expect(await accent()).not.toBe(own.accent);

  await page.getByRole("link", { name: "Dark", exact: true }).click();
  await expect(mark).toHaveAttribute("src", own.mark!);
  await expect(icon).toHaveAttribute("href", own.icon!);
  expect(await accent()).toBe(own.accent);

  await page.getByRole("link", { name: "Sakura", exact: true }).click();
  await page.reload();
  await expect(mark).toHaveAttribute("src", own.mark!);
});

// Owner 2026-12-19: the theme of the season stands beside the note, and the demo puts it on (`src/landing/season.ts`).
test("in spring the note points at Sakura, and the demo's scene shows it", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2027-04-10T12:00:00"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator(".sw-hinted").getByRole("link")).toHaveText("Sakura");
  const swatches = page.getByRole("list", { name: "Themes: try one in the demo" });
  await expect(swatches.getByRole("link", { name: "Christmas" })).toHaveCount(1);
  await expect(swatches.getByRole("link", { name: "Sakura" })).toHaveCount(1);
  await expect(page.locator('[data-stage] iframe[data-scene="plan"]')).toHaveAttribute("src", /[#&]to=blossom(&|$)/);
});

// Owner 2026-12-19: the demo has the whole height of the window; the way to sign up comes back below it.
test("the top bar scrolls away at the demo and comes back, slim, once the demo is read past", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const start = page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Start free" });
  await expect(start).toBeInViewport({ ratio: 1 });
  const go = (sel: string) => page.locator(sel).evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await go(".demo");
  await expect(start).not.toBeInViewport();
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await go("#trust");
  await expect(start).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(page.locator(".top")).not.toHaveClass(/\bback\b/);
  await expect(start).toBeInViewport({ ratio: 1 });
});

test("the switching block leads to both imports, GitHub and the comparisons; the footer keeps self-host, /ai and /alternatives", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");

  // The landing sells the cloud: no self-host command on it, an import per app, the code and the comparisons one click away.
  const trust = page.locator("#trust");
  await trust.scrollIntoViewIfNeeded();
  await expect(trust.getByRole("link", { name: "Import from TickTick" })).toHaveAttribute("href", "/app/signup");
  await expect(trust.getByRole("link", { name: "Import from Todoist" })).toHaveAttribute("href", "/app/signup");
  await expect(trust.getByRole("link", { name: "Open source" })).toHaveAttribute(
    "href",
    "https://github.com/todopia-app/todopia",
  );
  await expect(trust.getByText(/docker/i)).toHaveCount(0);
  await expect(trust.getByRole("link", { name: "Compare apps" })).toHaveAttribute("href", "/alternatives");

  // SEO/AEO footer links to /ai and /alternatives; self-host lives on GitHub
  const footer = page.locator("footer");
  await expect(footer.getByRole("link", { name: "Self-host with Docker" })).toHaveAttribute(
    "href",
    "https://github.com/todopia-app/todopia/tree/main/selfhost",
  );
  await expect(footer.getByRole("link", { name: "AI Assistants (MCP)" })).toHaveAttribute("href", "/ai");
  await expect(footer.getByRole("link", { name: "All alternatives" })).toHaveAttribute("href", "/alternatives");
  expect(errors).toEqual([]);
});

test("the loops load and play only near the screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const clips: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/landing/theme-") && r.url().endsWith(".mp4")) clips.push(r.url());
  });
  await page.goto("/");
  const loop = page.locator('.theme-tile[href="/app/demo#theme=halloween"] video');
  await expect.poll(() => loop.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  expect(clips).toEqual([]);

  await loop.scrollIntoViewIfNeeded();
  await expect.poll(() => loop.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
  expect(clips.some((u) => u.includes("theme-halloween"))).toBe(true);

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => loop.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
});

test("with reduced motion the loops stand still as pictures", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  const tile = page.locator('.theme-tile[href="/app/demo#theme=forest"]');
  await tile.scrollIntoViewIfNeeded();
  await drawn(page, 10);
  await expect(tile.locator("video")).toBeHidden();
  await expect(tile.locator("img")).toBeVisible();
  expect(await tile.locator("video").evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
});

/** The demo's frame stands whole in the window, and the page is at rest. */
async function expectRevealed(page: Page) {
  const pageTop = () => page.evaluate(() => window.scrollY);
  const height = page.viewportSize()!.height;
  const revealed = async () => {
    const r = (await page.locator(".demo").boundingBox())!;
    return r.y >= -1 && r.y + r.height <= height + 1;
  };
  // The glide may start a few frames after the press ends: wait for the frame to stand whole, then for the page to rest
  // (a rest check alone could pass before the glide began, make check 2026-11-30).
  await expect.poll(revealed).toBe(true);
  await expect
    .poll(async () => {
      const before = await pageTop();
      await drawn(page, 6);
      return before === (await pageTop());
    })
    .toBe(true);
  expect(await revealed()).toBe(true);
}

// The demo spans the page's width (owner 2026-11-26): until the visitor presses inside it, an up or down wheel over it
// scrolls the page; a press hands the wheel to the calendar, Esc hands it and the keyboard back to the page.
test("the wheel over the demo scrolls the page until a press inside; Esc gives it back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const box = page.locator(".demo");
  await box.scrollIntoViewIfNeeded();
  await expect(page.frameLocator('iframe[name="demo"]').getByRole("region", { name: "Calendar" })).toBeVisible();
  const frame = page.frames().find((f) => f.url().includes("/app/demo"))!;
  const calendarTop = () =>
    frame.evaluate(() => {
      const region = document.querySelector('[aria-label="Calendar"]')!;
      const scroller = [...region.querySelectorAll<HTMLElement>("*")].find((e) => e.scrollHeight > e.clientHeight + 50 && getComputedStyle(e).overflowY !== "visible");
      return scroller!.scrollTop;
    });
  const pageTop = () => page.evaluate(() => window.scrollY);
  const b = (await box.boundingBox())!;
  const over = { x: b.x + b.width * 0.4, y: b.y + b.height * 0.6 };

  let [p, c] = [await pageTop(), await calendarTop()];
  await page.mouse.move(over.x, over.y);
  await page.mouse.wheel(0, 300);
  await expect.poll(pageTop).toBeGreaterThan(p);
  expect(await calendarTop()).toBe(c);

  // A press on the hour gutter: the calendar takes the wheel, and the page glides the whole frame into view.
  const b2 = (await box.boundingBox())!;
  await page.mouse.click(b2.x + 40, b2.y + b2.height * 0.6);
  await expect(box).toHaveClass(/engaged/);
  await expectRevealed(page);
  await atRest(page);
  [p, c] = [await pageTop(), await calendarTop()];
  const b3 = (await box.boundingBox())!;
  await page.mouse.move(b3.x + b3.width * 0.4, b3.y + b3.height * 0.6);
  await page.mouse.wheel(0, 300);
  await expect.poll(calendarTop).toBeGreaterThan(c);
  expect(await pageTop()).toBe(p);

  // Esc: the page takes the wheel and the keyboard again.
  await page.keyboard.press("Escape");
  await expect(box).not.toHaveClass(/engaged/);
  p = await pageTop();
  await page.mouse.wheel(0, 300);
  await expect.poll(pageTop).toBeGreaterThan(p);
  p = await pageTop();
  await page.keyboard.press("PageDown");
  await expect.poll(pageTop).toBeGreaterThan(p);
});

// Owner 2026-12-19: only a press takes the demo. A swipe that went sideways over it neither stops its show nor scrolls its days.
test("a sideways wheel over the demo leaves it playing", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const box = page.locator(".demo");
  const show = page.locator("[data-features]");
  await box.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(show).toHaveClass(/\bplaying\b/, { timeout: 15000 });
  const b = (await box.boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.4, b.y + 300);
  await page.mouse.wheel(200, 10);
  await drawn(page, 20);
  await expect(box).not.toHaveClass(/engaged/);
  await expect(show).toHaveClass(/\bplaying\b/);
});

// Owner 2026-12-19: a visitor who scrolls to the demo and rests is carried until all of it is in the middle of the window;
// going on past it, nothing pulls them back.
test("the demo settles in the middle of the window when the visitor scrolls to it, and lets them go", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const show = page.locator("[data-features]");
  await expect(page.locator(".demo iframe.on")).toBeAttached({ timeout: 15000 });
  const gaps = () =>
    show.evaluate((el) => [el.querySelector(".fx-tabs")!.getBoundingClientRect().top, window.innerHeight - el.querySelector(".fx-captions")!.getBoundingClientRect().bottom]);
  await page.mouse.move(100, 300);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 100);
  await expect
    .poll(async () => {
      const [above, below] = await gaps();
      return above! > 0 && below! > 0 && Math.abs(above! - below!) < 4;
    })
    .toBe(true);
  const y = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 300);
  const gone = () => page.evaluate(() => window.scrollY);
  await expect.poll(gone).toBeGreaterThanOrEqual(y + 290);
  await page.clock.runFor(5000);
  expect(await gone()).toBeGreaterThanOrEqual(y + 290);
});

test("a page that moves on by another hand while it settles (the scrollbar) is not pulled back to the demo", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const y = () => page.evaluate(() => window.scrollY);
  const go = (sel: string) => page.locator(sel).evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await go(".demo");
  const demo = await y();
  await expect.poll(async () => (await page.clock.runFor(16), await y()), { intervals: [16] }).not.toBe(demo); // it settles
  await go("#trust");
  const trust = await y();
  await page.clock.runFor(3000);
  expect(await y()).toBe(trust);
});

test("a jump away whose scroll is not heard yet is no rest at the demo: the page stays where it went", async ({ page }) => {
  await page.addInitScript(() => {
    if (window === top) window.addEventListener("scroll", (e) => (window as unknown as { late?: true }).late && e.stopImmediatePropagation(), { capture: true });
  });
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.locator("#trust").evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.clock.runFor(32); // heard: the scroll went down
  await page.evaluate(() => {
    (window as unknown as { late?: true }).late = true; // a busy machine runs the timer before the frame that brings the event
    window.scrollTo({ top: 0, behavior: "instant" });
  });
  await page.clock.runFor(2000);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

// Owner 2026-12-20: a playing demo looks like a video, so it says it is none, on its edge and at the visitor's pointer.
test("a playing demo says it can be tried until it is the visitor's; a picked tab says it again", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const show = page.locator("[data-features]");
  const pill = show.getByRole("button", { name: "Not a video. Click to try" });
  const note = page.locator(".demo-hand").filter({ hasText: "Click to try" }).first(); // the AI block has its own
  await show.getByRole("tab", { name: "Plan", exact: true }).click();
  await expect(page.locator('[data-stage] iframe.on[data-scene="plan"]')).toBeAttached({ timeout: 15000 });
  await expect(pill).toBeVisible();

  await page.locator("[data-stage]").hover();
  await expect(note).toHaveClass(/\bon\b/);
  await show.getByRole("tab", { name: "Plan", exact: true }).hover();
  await expect(note).not.toHaveClass(/\bon\b/);

  await pill.click();
  await expect(pill).toBeHidden();
  await expect(show.getByText("It's yours now.")).toBeVisible();
  await page.locator("[data-stage]").hover();
  await expect(note).not.toHaveClass(/\bon\b/);

  await show.getByRole("tab", { name: "Goals", exact: true }).click();
  await expect(pill).toBeVisible();
});

// Owner 2026-12-19: a theme's click glides the page to the demo; a scroll of the visitor's own always wins.
test("after a theme's click the glide gives way to a scroll, and the wheel over the demo is still the page's", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator(".demo iframe.on")).toBeAttached({ timeout: 15000 });
  const y = () => page.evaluate(() => window.scrollY);
  const sakura = page.getByRole("link", { name: "Sakura", exact: true });
  const toSwatches = () => page.locator(".swatches").evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));

  // On its way up, a scroll down: the page goes down and stays there.
  await toSwatches();
  const from = await y();
  await sakura.click();
  await expect.poll(y).toBeLessThan(from);
  const turned = await y();
  await page.mouse.wheel(0, 600);
  await expect.poll(y).toBeGreaterThan(turned + 300);
  await page.clock.runFor(5000);
  expect(await y()).toBeGreaterThan(turned + 300);

  // Arrived, with the pointer over the demo.
  await toSwatches();
  await sakura.click();
  await expect.poll(() => demoTaken(page), { timeout: 5000 }).toBe(true);
  await page.clock.runFor(5000);
  const there = await y();
  await page.locator(".demo").hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(y).toBeGreaterThan(there + 500);
  await page.clock.runFor(5000);
  expect(await y()).toBeGreaterThan(there + 500);
});

// Owner 2026-11-27: an Esc that finds something open in the demo (a popup, a draft, a field being typed in) only closes
// or cancels it; the next Esc hands the page back. A press from a frame half out of view brings the whole frame in.
test("Esc in the demo closes its popup or edit first; the press brings the whole demo into view", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const box = page.locator(".demo");
  const demo = page.frameLocator('iframe[name="demo"]');
  await expect(demo.getByRole("region", { name: "Calendar" })).toBeVisible();
  // Half of the frame below the window, pressed before the page settles by itself: pressed on the move, Playwright misses
  // and scrolls the page its own way for another try.
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
  await page.evaluate(() => {
    const top = document.querySelector(".demo")!.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top - window.innerHeight / 2, behavior: "instant" });
  });

  // The first row: after the glide the pointer still stands over the frame.
  await demo.getByText("Call Dad back").first().click();
  await page.clock.resume();
  await expect(box).toHaveClass(/engaged/);
  const editor = demo.getByRole("dialog", { name: "Call Dad back" });
  await expect(editor).toBeVisible();
  await expectRevealed(page);
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await drawn(page, 6);
  await expect(box).toHaveClass(/engaged/);
  await page.keyboard.press("Escape");
  await expect(box).not.toHaveClass(/engaged/);

  // The motto edited in place: Esc cancels the edit, then hands the page back.
  await demo.getByRole("button", { name: "Motto" }).click();
  await expect(demo.getByRole("textbox", { name: "Motto" })).toBeFocused();
  await expect(box).toHaveClass(/engaged/);
  await page.keyboard.press("Escape");
  await expect(demo.getByRole("textbox", { name: "Motto" })).toBeHidden();
  await drawn(page, 6);
  await expect(box).toHaveClass(/engaged/);
  await page.keyboard.press("Escape");
  await expect(box).not.toHaveClass(/engaged/);
});

// The AI block (owner 2026-12-20): a request typed in a chat, the real app beside it doing it on an empty week, in the season's theme.
test("the AI block: the app does what is asked, takes it back, and is the visitor's on a press", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const block = page.locator("[data-assistant]");
  const frame = block.locator("iframe.on");
  const app = block.frameLocator("iframe.on");
  const card = (title: string) => app.getByRole("button", { name: new RegExp(`^${title}, `) });
  await expect(block.locator("iframe")).toHaveCount(0); // far below: it waits
  /** A request is carried out when it offers to take it back. */
  const done = (ask: string) => block.locator(`[data-ask="${ask}"]`).getByRole("button", { name: "Undo that" });

  await block.locator(".ask").scrollIntoViewIfNeeded();
  // The season's theme, the hero demo's; the chat beside it in the app's own ground.
  await expect(frame).toHaveAttribute("src", new RegExp(`scene=assistant&theme=${seasonOf(new Date())}$`), { timeout: 15000 });
  await expect(block.locator(".ask.dressed")).toBeVisible({ timeout: 15000 });
  const ground = await app.locator("html").evaluate((h) => getComputedStyle(h).getPropertyValue("--background"));
  expect(await block.locator(".ask").evaluate((e) => getComputedStyle(e).getPropertyValue("--background"))).toBe(ground);
  // The week is empty, the lists beside it hold the Inbox alone.
  await expect(app.locator(".card")).toHaveCount(0);
  await block.getByRole("tab", { name: "Empty your head" }).click();
  const story = block.locator('[data-ask="head"]');
  await sped(page, done("head"));
  await expect(story.locator("[data-part=did] li")).toHaveCount(4);
  // What the chat says is what the card says; the lists it needed are there.
  const when = (await story.locator("[data-part=did] li").filter({ hasText: "Do my taxes" }).locator("time").textContent())!;
  const taxes = (await card("Do my taxes").getAttribute("aria-label"))!;
  expect(taxes).toContain(when.split(" ")[0]!);
  expect(taxes).toContain(when.slice(when.indexOf(" ") + 1));
  const list = (name: string) => app.locator("[data-list-id]").filter({ has: app.getByRole("button", { name, exact: true }) });
  for (const name of ["Health", "Family & friends", "Home"]) await expect(list(name)).toBeVisible();

  await story.getByRole("button", { name: "Undo that" }).click();
  await expect(story.getByText("Done. Everything is back.")).toBeVisible();
  await expect(app.locator(".card")).toHaveCount(0);
  await expect(list("Home")).toHaveCount(0);

  // A press takes it, and it stays taken.
  await block.getByRole("tab", { name: "Plan my week" }).click();
  await sped(page, done("week"));
  await expect(block.locator('[data-ask="week"] [data-part=did] li')).toHaveCount(6);
  await card("Gym").first().click();
  await expect(block.getByText("It's yours now.")).toBeVisible();
  await expect(app.getByRole("dialog", { name: "Gym" })).toBeVisible();

  // A picked request starts a fresh app.
  await block.getByRole("tab", { name: "Before a trip" }).click();
  await expect(block.getByText("It's yours now.")).toBeHidden();
  await sped(page, done("trip"));
  await expect(block.locator('[data-ask="trip"] [data-part=did] li')).toHaveCount(5);
  await expect(card("Flight to Lisbon")).toBeVisible();
});

test("the AI block stands still with reduced motion until a request is picked", async ({ page }) => {
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const block = page.locator("[data-assistant]");
  await block.locator(".ask").scrollIntoViewIfNeeded();
  await expect(block.locator("iframe.on")).toBeAttached({ timeout: 15000 });
  await page.clock.runFor(10_000);
  await expect(block.locator("[data-part=did] li")).toHaveCount(0);
  await block.getByRole("tab", { name: "Empty your head" }).click();
  await expect(block.locator('[data-ask="head"] [data-part=did] li')).toHaveCount(4, { timeout: 15000 });
});

test("the AI block sets a goal, opens its page, puts its steps there one by one and then on the calendar; taken back, all of it is gone", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const block = page.locator("[data-assistant]");
  await block.locator(".ask").scrollIntoViewIfNeeded();
  await expect(block.locator("iframe.on")).toBeAttached({ timeout: 15000 });
  await block.getByRole("tab", { name: "Set a goal" }).click();
  const story = block.locator('[data-ask="goal"]');
  const app = block.frameLocator("iframe.on");
  const goalPage = app.locator('[aria-labelledby="goal-page-title"]');
  // The goal's page stands before its first step.
  await sped(page, goalPage.getByRole("heading", { name: "Run 5 km" }));
  await expect(goalPage.getByText("First easy run")).toHaveCount(0);
  for (const step of ["First easy run", "Get running shoes", "Second easy run"]) {
    await sped(page, goalPage.getByText(step));
    await expect(goalPage.getByText(step)).toBeInViewport();
  }
  // Then the page closes, and the steps stand on their days.
  await sped(page, story.getByRole("button", { name: "Undo that" }));
  await expect(goalPage).toHaveCount(0);
  for (const step of ["First easy run", "Get running shoes", "Second easy run"]) await expect(app.getByRole("button", { name: new RegExp(`^${step}, `) })).toBeVisible();
  // The goal, three steps and two parts of each.
  await expect(story.locator("[data-part=did] li:not(.sub)")).toHaveCount(4);
  await expect(story.locator("[data-part=did] li.sub")).toHaveCount(6);
  // What it opened took no focus: the keys are still the page's.
  await expect(block.getByRole("tab", { name: "Set a goal" })).toBeFocused();

  await story.getByRole("button", { name: "Undo that" }).click();
  await expect(app.locator(".card [data-goal-id]").filter({ hasText: /^5$/ })).toHaveCount(0);
  await expect(app.locator(".card")).toHaveCount(0);
});
