import { expect, type Browser, type Page } from "@playwright/test";
import { routeUnsplashImages } from "./fake-unsplash";
import {
  blur, browserWeekStart, calendar, createAccount, devSeedSeries, devSeedWeek, openAccountPage, ribbon, WORK_COVER, type TimedSlot,
} from "./session";

// The loaded calendar and what is done to it, shared by the counts (`work.spec.ts`) and by `make perf` (`perf/scenarios.ts`):
// 500 timed tasks and 50 repeating series in the week on screen (spec M3a §10.2), one task in eight with a cover.

export const VIEWPORT = { width: 1440, height: 900 };
/** Not an `expect`: one that does not hold at once reads the whole page for its message, and a count sees that work (`work.spec.ts`). */
export const synced = (page: Page) => page.locator('[data-sync="synced"][data-pending="0"]').waitFor({ state: "attached", timeout: 60_000 });

/** The app at rest: synced, nothing moving in the calendar. Counted too: whether the server's answer arrives within a frame or two is chance. */
export async function atRest(page: Page) {
  await synced(page);
  await still(page);
}

/**
 * What the app loads by itself once it is idle is there: the top bar's mascot, or its picture where there is no GPU
 * (`MascotSlot`), and the page has not changed for ten frames since (the bar's words find the middle anew). Before that
 * its work would fall into whatever is measured.
 */
export async function loaded(page: Page) {
  await expect(page.locator(".mascot-slot.static, [data-mascot-stage].ready")).toBeAttached({ timeout: 30_000 });
  await page.evaluate(async () => {
    let quiet = 0;
    const seen = new MutationObserver(() => (quiet = 0));
    seen.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    for (; quiet < 10; quiet++) await new Promise((r) => requestAnimationFrame(r));
    seen.disconnect();
  });
}

/** The ribbon has neither scrolled nor changed its days for ten frames. */
export const still = (page: Page) =>
  ribbon(page).evaluate(async (el) => {
    const now = () => `${el.scrollLeft} ${el.scrollTop} ${el.querySelectorAll(".day[data-date]").length}`;
    for (let was = now(), quiet = 0; quiet < 10; ) {
      await new Promise((r) => requestAnimationFrame(r));
      quiet = now() === was ? quiet + 1 : 0;
      was = now();
    }
  });

/** Ctrl+wheel steps of ±16, one a frame: 1 → 4 → the floor (the day fills the grid) → 1. Resolves to the number of steps. */
export const zoom = (page: Page) =>
  ribbon(page).evaluate(async (el) => {
    const px = () => parseFloat(el.querySelector<HTMLElement>(".body")!.style.getPropertyValue("--px-per-min") || "1");
    const box = el.getBoundingClientRect();
    let steps = 0;
    const wheel = async (deltaY: number) => {
      el.dispatchEvent(new WheelEvent("wheel", { deltaY, ctrlKey: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, bubbles: true, cancelable: true }));
      steps++;
      await new Promise((r) => requestAnimationFrame(r));
    };
    while (px() < 4) await wheel(-16);
    for (let was = Infinity; px() < was; ) {
      was = px();
      await wheel(16);
    }
    while (px() < 1) await wheel(-16);
    return steps;
  });

/** `days` columns to the right in `steps` frames. */
export const scrollDays = (page: Page, days: number, steps: number) =>
  ribbon(page).evaluate(
    async (el, [days, steps]) => {
      const canvas = el.querySelector<HTMLElement>(".canvas")!;
      const colW = parseFloat(canvas.querySelector<HTMLElement>(".days")!.style.width) / parseFloat(canvas.style.getPropertyValue("--canvas-days"));
      const dx = days! * colW;
      let carry = 0;
      for (let i = 0; i < steps!; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const want = el.scrollLeft + dx / steps! + carry;
        el.scrollLeft = want;
        carry = want - el.scrollLeft;
      }
    },
    [days, steps],
  );

/**
 * An init script: the page's clock on this week's Tuesday at 10:00, running on from there at every load. The now line does
 * not move on in the middle of a count, and the counts are the same at any time of any day: today is a column like no other
 * (its now line, the days behind it), so what a drop repaints followed the weekday the tests ran on.
 */
export function steadyClock() {
  const now = Date.now;
  const tuesday = new Date();
  tuesday.setDate(tuesday.getDate() - ((tuesday.getDay() + 6) % 7) + 1);
  tuesday.setHours(10, 0, 0, 0);
  const back = now() - tuesday.getTime();
  window.Date = class extends Date {
    constructor(...at: unknown[]) {
      super(...((at.length === 0 ? [now() - back] : at) as [number]));
    }
    static override now = () => now() - back;
  } as DateConstructor;
}

/** A page with the loaded week on screen, synced. `steady`: on the clock of `steadyClock`. */
export async function loadedWeek(browser: Browser, o: Pick<Parameters<typeof openAccountPage>[2] & object, "context"> & { steady?: boolean } = { context: { reducedMotion: "reduce" } }) {
  const account = await createAccount();
  let week = "";
  let tasks: Array<{ id: string } & TimedSlot> = [];
  const page = await openAccountPage(browser, account, {
    context: { viewport: VIEWPORT, ...o.context },
    beforeGoto: async (ctx, p) => {
      if (o.steady) await ctx.addInitScript(steadyClock);
      await routeUnsplashImages(ctx);
      week = await browserWeekStart(p);
      tasks = await devSeedWeek(p, account, week, 500, WORK_COVER);
      await devSeedSeries(p, account, week, 50);
    },
  });
  await blur(page);
  await expect(calendar(page).locator(".card:not(.virtual)")).toHaveCount(550, { timeout: 30_000 });
  await synced(page);
  await loaded(page);
  await atEight(page);
  return { page, workspaceId: account.workspaceId, week, tasks };
}

/** 08:00 at the top of the grid: the app opens at the present hour, and the cards in view, so the counts, would follow the clock. */
export const atEight = (page: Page) =>
  ribbon(page).evaluate((el) => {
    el.scrollTop = 480 * parseFloat(el.querySelector<HTMLElement>(".body")!.style.getPropertyValue("--px-per-min") || "1");
  });

/** Where a press reaches a card with room to drag it: the cards in view by day and hour (the order of the days in the DOM follows the jumps made). */
export const pressable = (page: Page) =>
  ribbon(page).evaluate((el) => {
    const view = el.getBoundingClientRect();
    return [...el.querySelectorAll<HTMLElement>(".card:not(.virtual) button[data-task-id]")].flatMap((c) => {
      const r = c.getBoundingClientRect();
      const [x, y] = [r.right - 8, r.top + r.height / 2];
      const inView = r.left > view.left + 80 && x < view.right - 300 && r.top > view.top + 150 && y < view.bottom - 200;
      return inView && document.elementFromPoint(x, y)?.closest("[data-task-id]") === c ? [{ id: c.dataset.taskId!, x, y }] : [];
    }).sort((a, b) => a.x - b.x || a.y - b.y);
  });
