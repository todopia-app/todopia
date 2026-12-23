import { expect, test, type Browser, type CDPSession, type Locator, type Page } from "@playwright/test";
import { calendar, createTasksIn, createTimedTasks, NO_SYNTHETIC_TOUCH_SCROLL, sheetHandle, showCalendar, showLists, signedInPage, SYNTHETIC_TOUCH_SCROLL, taskRow, todayIso } from "./session";

// Calendar touch gestures (M3b spec §5.3, Task 9: the two-touch model) on a phone (375 × 812,
// `isMobile`, `hasTouch`), Chromium only (`auth`; plan ruling R9: CDP `Input.dispatchTouchEvent`):
// a hold on an empty slot opens a default-duration draft that is then named; a hold lifts a card,
// then a second touch moves it and a third resizes it by its bottom handle; a swipe on a card
// scrolls the day. The phone page is driven through CDP and `page.evaluate` only: any Playwright
// locator or action injects its script, which adds non-passive touch listeners on `window` (Task 1
// finding) and so would make every touch sequence wait for the main thread, hiding exactly the scroll
// problems this spec is about (asserted at the end of each test). Serial, like `calendar.spec.ts`'s
// phone tests: a synthesized touch in one emulated phone is unreliable while another takes touches.

test.describe.configure({ mode: "default" });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Longer than the touch hold (300 ms), shorter than a long press. */
const HOLD = 400;

const scrollTop = (page: Page) => page.evaluate(() => document.querySelector(".ribbon")!.scrollTop);

interface Phone {
  page: Page;
  cdp: CDPSession;
  close(): Promise<void>;
}

/** The signed-in user's phone on the calendar (Day, today), the grid scrolled so 08:00 is at its top. */
async function phone(browser: Browser, desktop: Page): Promise<Phone> {
  const context = await browser.newContext({ baseURL: desktop.url(), isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect.poll(() => page.evaluate(() => document.querySelector("[data-testid=shell]") !== null), { timeout: 15_000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => document.querySelector(".ribbon .day") !== null)).toBe(true);
  // The ribbon puts the current time in view when it is first shown: 08:00 at the top once that is done.
  await expect
    .poll(async () => {
      await page.evaluate(() => (document.querySelector(".ribbon")!.scrollTop = 480));
      await sleep(200);
      return scrollTop(page);
    })
    .toBe(480);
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

/** A touch from (x, y) to (x + dx, y + dy) in `steps` moves, without a hold, then lifted. */
async function drag(cdp: CDPSession, x: number, y: number, dx: number, dy: number, steps = 6) {
  await touch(cdp, "touchStart", x, y);
  for (let i = 1; i <= steps; i++) {
    await touch(cdp, "touchMove", x + (dx * i) / steps, y + (dy * i) / steps);
    await sleep(16);
  }
  await touch(cdp, "touchEnd");
}

/** A touch held still at (x, y) past the hold, then lifted. */
async function hold(cdp: CDPSession, x: number, y: number) {
  await touch(cdp, "touchStart", x, y);
  await sleep(HOLD);
  await touch(cdp, "touchEnd");
}

/** The rect of the first element matching `selector`, in viewport px. */
const rectOf = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const r = document.querySelector(s)!.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  }, selector);

/** The card of task `id`: its `--start-min`, `--dur-min` and whether it is lifted. */
const cardState = (page: Page, id: string) =>
  page.evaluate((id) => {
    const card = document.querySelector(`.ribbon [data-task-id="${id}"]`)?.closest<HTMLElement>(".card");
    return card ? { start: card.style.getPropertyValue("--start-min"), dur: card.style.getPropertyValue("--dur-min"), lifted: card.classList.contains("lifted") } : undefined;
  }, id);

/** Non-passive touch listeners on `window` and on the ribbon, not on what is in it: a card has one (`hold-scroll.ts`), a touch beside the cards scrolls on the compositor. */
async function blockingTouchListeners(cdp: CDPSession): Promise<string[]> {
  const found: string[] = [];
  for (const expression of ["window", "document.querySelector('.ribbon')"]) {
    const { result } = await cdp.send("Runtime.evaluate", { expression });
    const { listeners } = await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId!, depth: 1 });
    found.push(...listeners.filter((l) => l.type.startsWith("touch") && (!l.passive || l.type === "touchmove")).map((l) => `${expression}: ${l.type}`));
  }
  return found;
}

test("a hold on an empty slot opens a default-duration draft; naming it creates the task there", async ({ browser }) => {
  const { page: desktop } = await signedInPage(browser);
  const p = await phone(browser, desktop);
  const { page, cdp } = p;
  const today = await todayIso(page);
  const column = await rectOf(page, `.ribbon .day[data-date="${today}"]`);
  // 14:07 on today's column (1 px a minute).
  const x = column.x + column.width / 2;
  const y = column.y + 847;

  // A tap creates nothing.
  await touch(cdp, "touchStart", x, y);
  await touch(cdp, "touchEnd");
  await sleep(HOLD);
  expect(await page.evaluate(() => document.querySelector(".ribbon .draft"))).toBeNull();

  await hold(cdp, x, y);
  await expect.poll(() => page.evaluate(() => document.querySelector(".ribbon .draft input")?.getAttribute("aria-label"))).toMatch(/\b(14|2):00.*\b(15|3):00/);
  // The field kept the focus through the touch's release (its compatibility mousedown is prevented).
  await sleep(200);
  expect(await page.evaluate(() => document.activeElement === document.querySelector(".ribbon .draft input"))).toBe(true);
  await cdp.send("Input.insertText", { text: "Standup" });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await expect
    .poll(() =>
      page.evaluate((date) => {
        const card = [...document.querySelectorAll<HTMLElement>(`.ribbon .day[data-date="${date}"] .card`)].find((c) => c.textContent?.includes("Standup"));
        return card ? `${card.style.getPropertyValue("--start-min")} ${card.style.getPropertyValue("--dur-min")}` : undefined;
      }, today),
    )
    .toBe("840 60");
  expect(await page.evaluate(() => document.querySelector(".ribbon .draft"))).toBeNull();
  expect(await blockingTouchListeners(cdp)).toEqual([]);
  await p.close();
});

test("a hold let go in place lifts a card; a second touch moves it, a third resizes it by its bottom handle; the page never scrolls", async ({ browser }) => {
  const { page: desktop, workspaceId } = await signedInPage(browser);
  const today = await todayIso(desktop);
  const [id] = await createTimedTasks(desktop, workspaceId, [{ date: today, minute: 600, dur: 60 }], "Call");
  const p = await phone(browser, desktop);
  const { page, cdp } = p;
  await expect.poll(() => cardState(page, id!)).toEqual({ start: "600", dur: "60", lifted: false });
  const body = `.ribbon [data-task-id="${id}"]`;

  // The hold lifts it; let go in place it stays lifted.
  let r = await rectOf(page, body);
  await touch(cdp, "touchStart", r.x + r.width * 0.25, r.y + r.height / 2);
  await sleep(HOLD);
  await sleep(HOLD);
  await expect.poll(() => cardState(page, id!)).toEqual({ start: "600", dur: "60", lifted: true });
  expect(await page.evaluate(() => document.querySelector(".calendar [aria-live=polite]")?.textContent)).toBe("Lifted. Drag to move, use the handles to change the time");
  await touch(cdp, "touchEnd");
  await sleep(200);
  // The release opened nothing (a browser's click after the hold is swallowed).
  expect(await page.evaluate(() => document.querySelector("[role=dialog]"))).toBeNull();
  expect(await page.evaluate((s) => getComputedStyle(document.querySelector(s)!).touchAction, body)).toBe("none");

  // A second touch on the body moves it an hour down, without a hold; nothing scrolls.
  const top = await scrollTop(page);
  r = await rectOf(page, body);
  await drag(cdp, r.x + r.width * 0.25, r.y + r.height / 2, 0, 60);
  await expect.poll(() => cardState(page, id!)).toEqual({ start: "660", dur: "60", lifted: true });
  expect(await scrollTop(page)).toBe(top);

  // A third on the bottom handle makes it two hours long.
  const handle = await rectOf(page, `${body} .handle[data-part="bottom"]`);
  await drag(cdp, handle.x + handle.width / 2, handle.y + handle.height / 2, 0, 60);
  await expect.poll(() => cardState(page, id!)).toEqual({ start: "660", dur: "120", lifted: true });
  expect(await scrollTop(page)).toBe(top);
  expect(await page.evaluate(() => document.querySelector(".ribbon .draft"))).toBeNull();
  expect(await blockingTouchListeners(cdp)).toEqual([]);
  await p.close();
});

test("a hold carries the card in the same touch: it moves with the finger, the day does not scroll, and it is put down", async ({ browser }) => {
  const { page: desktop, workspaceId } = await signedInPage(browser);
  const today = await todayIso(desktop);
  const [id] = await createTimedTasks(desktop, workspaceId, [{ date: today, minute: 600, dur: 60 }], "Call");
  const p = await phone(browser, desktop);
  const { page, cdp } = p;
  await expect.poll(() => cardState(page, id!)).toEqual({ start: "600", dur: "60", lifted: false });
  const top = await scrollTop(page);
  const r = await rectOf(page, `.ribbon [data-task-id="${id}"]`);
  const [x, y] = [r.x + r.width * 0.25, r.y + r.height / 2];
  await touch(cdp, "touchStart", x, y);
  await sleep(HOLD);
  for (let i = 1; i <= 8; i++) {
    await touch(cdp, "touchMove", x, y + (60 * i) / 8);
    await sleep(16);
  }
  // What moves is the card itself: its checkbox keeps its size.
  const boxOf = (selector: string) => page.evaluate((s) => document.querySelector(s)?.getBoundingClientRect().width, selector);
  expect(await boxOf(".ribbon .ghost .box")).toBe(await boxOf(`.card:has([data-task-id="${id}"]) .check .check`));
  await touch(cdp, "touchEnd");
  await expect.poll(() => cardState(page, id!)).toEqual({ start: "660", dur: "60", lifted: false });
  expect(await scrollTop(page)).toBe(top);
  expect(await page.evaluate(() => document.querySelector("[role=dialog]"))).toBeNull();
  await p.close();
});

test("a swipe on a card scrolls the day: nothing lifts, nothing moves", async ({ browser }) => {
  test.skip(!SYNTHETIC_TOUCH_SCROLL, NO_SYNTHETIC_TOUCH_SCROLL);
  const { page: desktop, workspaceId } = await signedInPage(browser);
  const today = await todayIso(desktop);
  const [id] = await createTimedTasks(desktop, workspaceId, [{ date: today, minute: 660, dur: 120 }], "Review");
  const p = await phone(browser, desktop);
  const { page, cdp } = p;
  await expect.poll(() => cardState(page, id!)).toEqual({ start: "660", dur: "120", lifted: false });
  const r = await rectOf(page, `.ribbon [data-task-id="${id}"]`);
  const top = await scrollTop(page);
  // The browser drives the swipe on its own timer, as a finger would (200 px up, so the day scrolls down).
  await cdp.send("Input.synthesizeScrollGesture", {
    x: r.x + r.width * 0.25,
    y: r.y + r.height / 2,
    xDistance: 0,
    yDistance: -200,
    gestureSourceType: "touch",
    speed: 800,
  });
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(top + 100);
  await sleep(HOLD);
  expect(await cardState(page, id!)).toEqual({ start: "660", dur: "120", lifted: false });
  expect(await page.evaluate(() => document.querySelector(".ribbon .ghost, .ribbon .draft"))).toBeNull();
  expect(await blockingTouchListeners(cdp)).toEqual([]);
  await p.close();
});

test("a finger takes a task from the sheet to a day, and back; the hint has done its work", async ({ browser }) => {
  const { page } = await signedInPage(browser, { context: { isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } } });
  await showLists(page);
  await createTasksIn(page, "Inbox", ["Gift", "Card"]);
  await showCalendar(page);
  await sheetHandle(page).tap();
  await expect(page.getByText("Hold a task, then drag it to a day")).toBeVisible();
  await sleep(400); // the slide
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const carry = async (from: Locator, to: () => Promise<{ x: number; y: number }>) => {
    const f = (await from.boundingBox())!;
    const [x, y] = [f.x + f.width / 2, f.y + f.height / 2];
    await send("touchStart", x, y);
    await sleep(400);
    const t = await to();
    for (let i = 1; i <= 12; i++) {
      await send("touchMove", x + ((t.x - x) * i) / 12, y + ((t.y - y) * i) / 12);
      await sleep(16);
    }
    await sleep(300);
    await send("touchEnd");
  };
  const day = async () => {
    const r = (await page.locator(".ribbon").boundingBox())!;
    return { x: r.x + r.width * 0.6, y: r.y + r.height * 0.7 };
  };
  const card = calendar(page).getByRole("button", { name: /^Gift, / });
  await carry(taskRow(page, "Gift").getByText("Gift"), day);
  await expect(card).toBeVisible();
  await expect(taskRow(page, "Gift")).toHaveCount(0);
  // The lists are back, above them what was dropped, and no hint.
  await expect(sheetHandle(page)).toHaveAccessibleName("Hide the lists");
  await expect(page.getByText("Hold a task, then drag it to a day")).toHaveCount(0);
  await expect.poll(async () => (await card.boundingBox())!.y < (await sheetHandle(page).boundingBox())!.y).toBe(true);
  await sleep(500); // the calendar's scroll to it

  // Back: beside the task under the finger, never inside it.
  await carry(card, async () => {
    const r = (await taskRow(page, "Card").boundingBox())!;
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await expect(card).toHaveCount(0);
  const depth = (title: string) => taskRow(page, title).locator("xpath=ancestor-or-self::*[@data-depth][1]").getAttribute("data-depth");
  await expect(taskRow(page, "Gift")).toBeVisible();
  expect(await depth("Gift")).toBe(await depth("Card"));
  await page.context().close();
});
