import { expect, test, type Browser, type CDPSession, type Page } from "@playwright/test";
import { createTimedTasks, seedTasks, signedInPage, todayIso } from "./session";

// Touch and the selection (M4c plan rulings R19 / C4, spec §4.3 [agent] row) on a phone (375 × 812,
// `isMobile`, `hasTouch`), Chromium only (`auth`: CDP `Input.dispatchTouchEvent`, as
// `calendar-touch.spec.ts`): a touch press counts on its lift, never when the browser cancelled the
// pointer to pan, so scrolling the lists or the calendar with a finger selects or clears nothing,
// and a tap selects. Like that spec, the phone page is driven through CDP and `page.evaluate` only: a
// Playwright locator or action injects script that adds non-passive touch listeners and so would
// make every touch wait for the main thread, hiding the very scroll this spec is about.

test.describe.configure({ mode: "default" });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Phone {
  page: Page;
  cdp: CDPSession;
  close(): Promise<void>;
}

/** The signed-in user's phone: Lists pane first, with the desktop's tasks arrived. */
async function phone(browser: Browser, desktop: Page): Promise<Phone> {
  const context = await browser.newContext({ baseURL: desktop.url(), isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect.poll(() => page.evaluate(() => document.querySelector("[data-testid=shell]") !== null), { timeout: 15_000 }).toBe(true);
  const cdp = await context.newCDPSession(page);
  return {
    page,
    cdp,
    close: async () => {
      await context.close();
      await desktop.context().close();
    },
  };
}

const touch = (cdp: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
  cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });

/** A touch from (x, y) by (dx, dy) in six moves, no hold, lifted: a pan. */
async function swipe(cdp: CDPSession, x: number, y: number, dx: number, dy: number) {
  await touch(cdp, "touchStart", x, y);
  for (let i = 1; i <= 6; i++) {
    await touch(cdp, "touchMove", x + (dx * i) / 6, y + (dy * i) / 6);
    await sleep(16);
  }
  await touch(cdp, "touchEnd");
  await sleep(150);
}

/** A tap: down and up at once. */
async function tap(cdp: CDPSession, x: number, y: number) {
  await touch(cdp, "touchStart", x, y);
  await sleep(40);
  await touch(cdp, "touchEnd");
  await sleep(150);
}

/** The key of the selected sidebar row, `null` for none. */
const selectedKey = (page: Page) => page.evaluate(() => document.querySelector("aside [data-task-id].selected")?.getAttribute("data-key") ?? null);
const selectedCards = (page: Page) => page.evaluate(() => document.querySelectorAll("[data-surface=calendar] .selected").length);

/** The visible task rows' slots, top to bottom, as `{key, x, y, h}` of their boxes. */
const rows = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector("aside .list")!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>("aside .slot[data-task-id]")]
      .map((s) => ({ key: s.dataset.key!, rect: s.getBoundingClientRect() }))
      .filter((r) => r.rect.top >= list.top && r.rect.bottom <= list.bottom)
      .sort((a, b) => a.rect.top - b.rect.top)
      .map((r) => ({ key: r.key, x: r.rect.left, y: r.rect.top + r.rect.height / 2 }));
  });

const listScroll = (page: Page) => page.evaluate(() => document.querySelector("aside .list")!.scrollTop);

/**
 * Waits out a pan's momentum (the list may glide on for ~0.5 s): the rows are read, and tapped, at
 * rest. Read across frames: headless Chromium advances a fling only as it draws, so a plain poll of
 * `scrollTop` can see a pause the next touch then finishes (the tap landing a row further).
 */
async function settled(page: Page) {
  await page.evaluate(async () => {
    const list = document.querySelector("aside .list")!;
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    for (let still = 0, last = list.scrollTop; still < 10; ) {
      await frame();
      still = list.scrollTop === last ? still + 1 : 0;
      last = list.scrollTop;
    }
  });
}

/** Closes the editor a tap opened (full on a phone) with `Esc`. */
async function closeEditor(page: Page) {
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => document.querySelector("[role=dialog]") === null)).toBe(true);
}

test("a touch scroll over the lists selects and clears nothing, and a tap selects", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page: desktop, workspaceId } = await signedInPage(browser);
  await seedTasks(desktop, workspaceId, 40);
  await expect(desktop.locator('[data-sync="synced"]')).toBeAttached();
  const { page, cdp, close } = await phone(browser, desktop);
  await expect.poll(async () => (await rows(page)).length, { timeout: 15_000 }).toBeGreaterThan(5);

  // A pan starting on a row's title: the list scrolls, nothing is selected.
  const first = (await rows(page))[2]!;
  await swipe(cdp, 150, first.y, 0, -200);
  await settled(page);
  expect(await listScroll(page)).toBeGreaterThan(50);
  expect(await selectedKey(page)).toBeNull();

  // A tap on a title selects its row on lift (and opens the editor, full on a phone).
  const tapped = (await rows(page))[1]!;
  await tap(cdp, 150, tapped.y);
  await expect.poll(() => selectedKey(page)).toBe(tapped.key);
  await closeEditor(page);
  expect(await selectedKey(page)).toBe(tapped.key);

  // A pan over other rows keeps it.
  const before = await listScroll(page);
  await swipe(cdp, 150, (await rows(page))[3]!.y, 0, -150);
  await settled(page);
  expect(await listScroll(page)).toBeGreaterThan(before);
  expect(await selectedKey(page)).toBe(tapped.key);

  // And a tap on another row moves it.
  const other = (await rows(page)).find((r) => r.key !== tapped.key)!;
  await tap(cdp, 150, other.y);
  await expect.poll(() => selectedKey(page)).toBe(other.key);
  await closeEditor(page);

  // A tap on the header of the lists (inside the surface, not a task) clears it.
  const header = await page.evaluate(() => {
    document.querySelector("aside .list")!.scrollTop = 0; // the header scrolls with the lists
    const r = document.querySelector("aside .head-box")!.getBoundingClientRect();
    return { x: r.left + 3, y: r.top + 3 }; // beside the search field
  });
  await tap(cdp, header.x, header.y);
  await expect.poll(() => selectedKey(page)).toBeNull();
  await close();
});

test("a touch scroll over the calendar selects and clears nothing, and a tap on a card selects it", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page: desktop, workspaceId } = await signedInPage(browser);
  const today = await todayIso(desktop);
  await createTimedTasks(desktop, workspaceId, [{ date: today, minute: 540, dur: 120 }, { date: today, minute: 780, dur: 60 }], "Card");
  await expect(desktop.locator('[data-sync="synced"]')).toBeAttached();
  const { page, cdp, close } = await phone(browser, desktop);
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[role=radio]")].find((r) => r.textContent?.trim() === "Calendar")!.click());
  await expect.poll(() => page.evaluate(() => document.querySelectorAll(".ribbon .card").length), { timeout: 15_000 }).toBe(2);
  // The ribbon puts the current time in view when it is first shown: 08:00 at the top once that is done.
  await expect
    .poll(async () => {
      await page.evaluate(() => (document.querySelector(".ribbon")!.scrollTop = 480));
      await sleep(200);
      return page.evaluate(() => document.querySelector(".ribbon")!.scrollTop);
    })
    .toBe(480);
  const rectOf = (selector: string) =>
    page.evaluate((s) => {
      const r = document.querySelector(s)!.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, bottom: r.bottom };
    }, selector);
  const scrollTop = () => page.evaluate(() => document.querySelector(".ribbon")!.scrollTop);

  // A pan starting on a card: the day scrolls, nothing is selected.
  const card = await rectOf(".ribbon .card .open");
  await swipe(cdp, card.x, card.y, 0, -120);
  expect(await scrollTop()).toBeGreaterThan(480);
  expect(await selectedCards(page)).toBe(0);

  // A tap on a card selects it (and opens the editor, full on a phone); closing it leaves it selected.
  // Back at 08:00 first: after the pan the card sits under the sticky header rows.
  await page.evaluate(() => (document.querySelector(".ribbon")!.scrollTop = 480));
  await sleep(200);
  const tapped = await rectOf(".ribbon .card .open");
  expect(await hitIs(page, tapped.x, tapped.y, ".card .open")).toBe(true);
  await tap(cdp, tapped.x, tapped.y);
  await expect.poll(() => selectedCards(page)).toBe(1);
  await closeEditor(page);
  expect(await selectedCards(page)).toBe(1);

  // A pan over empty grid keeps it; a tap on an empty slot clears it.
  const empty = await page.evaluate(() => {
    const day = document.querySelector(".ribbon .card")!.closest(".day")!.getBoundingClientRect();
    const view = document.querySelector(".ribbon")!.getBoundingClientRect();
    return { x: day.left + 6, y: view.top + view.height - 60 };
  });
  expect(await hitIs(page, empty.x, empty.y, ".day")).toBe(true);
  const top = await scrollTop();
  await swipe(cdp, empty.x, empty.y, 0, -100);
  expect(await scrollTop()).not.toBe(top);
  expect(await selectedCards(page)).toBe(1);
  await page.evaluate(() => (document.querySelector(".ribbon")!.scrollTop = 480));
  await sleep(200);
  await tap(cdp, empty.x, empty.y);
  await expect.poll(() => selectedCards(page)).toBe(0);
  await close();
});

/** Whether the topmost element at (x, y) is, or is inside, an element matching `selector`. */
const hitIs = (page: Page, x: number, y: number, selector: string) =>
  page.evaluate(([px, py, sel]) => document.elementFromPoint(px as number, py as number)?.closest(sel as string) != null, [x, y, selector] as const);
