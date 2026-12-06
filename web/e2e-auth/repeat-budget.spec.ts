import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { reportFrameEnv } from "./budget-env";
import { blur, browserWeekStart, calendar, createAccount, devSeedTasks, leftDate, modKey, openAccountPage } from "./session";

reportFrameEnv(test);

// The repeat budget (spec M5b §11.2), measured on the real app in the production `dist/` build the `auth`
// project drives (ADR 0009), Chromium only (frame timing in headless WebKit is not trustworthy, §9.1): `x` on a
// selected series' card with 10 000 tasks, 50 of them series (10 daily, 20 weekly, 20 monthly / yearly: `devSeedTasks`
// `repeat`), → the next paint ≤ 16 ms p95 (20 samples, each undone). The probe is the one of
// `selection-budget.spec.ts`: a `MutationObserver` callback right after the DOM change (its layout read forces the
// layout), plus the next frame's rendering step (a message posted from its `requestAnimationFrame` runs after the
// frame's style, layout and paint); the vsync wait between the two is not work and is left out. The change that
// counts is the done copy's card appearing in the week (the current occurrence completed: a copy on its day and the
// series moved on). A failing budget is reported, never loosened.
//
// The probe runs with reduced motion (the completion moment's CSS animations are off; the flash still shows its
// state). With motion on, the probe reads about one vsync more ("rendering step" 1 ms -> 14 ms, the work unchanged),
// and only in the gap between its own `requestAnimationFrame` and the message it posts from there, when the done
// copy MOUNTS into the calendar with its animation running; that gap is the probe's, not the user's (`selection-budget`
// runs the same animations on `x` at ~0.7 ms of work). The second test measures what the user feels with motion ON:
// Event Timing, `x` keydown -> the next shown frame (it includes the wait for the vsync, which the probe leaves out).
// Reduced motion: 16 ms in 40 of 40 presses. Motion on: 16 ms in about nine of ten presses and 24 ms (one more
// frame) in the rest, never more (measured in three runs: 2, 1 and 4 of 20 at 24 ms). So the guard allows no press
// above 24 ms, not the p95 <= 16 ms the probe holds with motion off. This waits for the owner's acceptance (budgets
// are the owner's call, ADR 0019).

const TASKS = 10_000;
const SERIES = 50;
const P95_MS = 16;
const TOGGLES = 20;
const WARMUP = 3;
/** Event Timing rounds durations to 8 ms; 16 ms is "the next frame". The API reports only entries of at least 16 ms. */
const FRAME_MS = 16;
/** With motion on, a press may show one frame late (24 ms), no later. */
const MOTION_ON_MAX_MS = 24;

interface Probe {
  armed: boolean;
  at: number;
  /** The number of done cards in the ribbon before the press: the sample ends when there are more. */
  done: number;
  samples: Array<{ work: number; render: number }>;
}
type Win = Window & { __p: Probe };

/** Installed before the app's scripts on every load of the page. */
function installProbe() {
  const p: Probe = { armed: false, at: 0, done: 0, samples: [] };
  (window as unknown as Win).__p = p;
  addEventListener(
    "keydown",
    (e) => {
      if (p.armed && e.key === "x") p.at = performance.now();
    },
    true,
  );
  new MutationObserver(() => {
    if (!p.armed || p.at === 0) return;
    if (document.querySelectorAll(".ribbon .card.done").length <= p.done) return;
    p.armed = false;
    document.querySelector(".ribbon .card.done")?.getBoundingClientRect(); // style and layout of everything changed so far
    const work = performance.now() - p.at;
    p.at = 0;
    requestAnimationFrame(() => {
      const frame = performance.now();
      const ch = new MessageChannel();
      ch.port1.onmessage = () => p.samples.push({ work, render: performance.now() - frame });
      ch.port2.postMessage(0);
    });
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
}

const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!;
const p50 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const fmt = (xs: number[]) => `n=${xs.length}, p50 ${p50(xs).toFixed(1)} ms, p95 ${p95(xs).toFixed(1)} ms, max ${Math.max(...xs).toFixed(1)} ms`;

const doneCards = (page: Page) => page.locator(".ribbon .card.done").count();
const sampleCount = (page: Page) => page.evaluate(() => (window as unknown as Win).__p.samples.length);

test.describe.configure({ mode: "serial" });

test.describe("with 10 000 tasks, 50 of them series", () => {
  let context: BrowserContext;
  let page: Page;
  let ids: string[];

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    const account = await createAccount();
    let week = "";
    // Taken in turn, ten rules five times over: 10 daily, 20 weekly, 10 monthly and 10 yearly series.
    const rrules = [...Array(2).fill("FREQ=DAILY"), ...Array(4).fill("FREQ=WEEKLY"), ...Array(2).fill("FREQ=MONTHLY"), ...Array(2).fill("FREQ=YEARLY")] as string[];
    page = await openAccountPage(browser, account, {
      context: { viewport: { width: 1440, height: 900 } },
      beforeGoto: async (_ctx, p) => {
        await p.emulateMedia({ reducedMotion: "reduce" });
        week = await browserWeekStart(p);
        const titles = await devSeedTasks(account, TASKS, { repeat: { share: SERIES / TASKS, rrules, from: week } }, p);
        expect(titles).toHaveLength(TASKS);
      },
    });
    context = page.context();
    await blur(page);
    await expect.poll(() => leftDate(page)).toBe(week);
    await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
    await page.addInitScript(installProbe);
    await page.reload();
    await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
    // The current occurrence of every series is a card of the week (a start in the first 7 days, repeating from there).
    await expect(calendar(page).locator(".card:not(.virtual) button[data-occurrence]")).toHaveCount(SERIES, { timeout: 30_000 });
    ids = await calendar(page)
      .locator(".card:not(.virtual) button[data-occurrence]")
      .evaluateAll((buttons) => buttons.map((b) => (b as HTMLElement).dataset.taskId!));
    expect(ids).toHaveLength(SERIES);
  });

  test.afterAll(async () => {
    await context.close();
  });

  test("x on a selected series card paints the completed copy within 16 ms (p95)", async () => {
    test.setTimeout(180_000);
    const mod = await modKey(page);
    for (let i = 0; i < WARMUP + TOGGLES; i++) {
      const button = calendar(page).locator(`.card:not(.virtual) button[data-task-id="${ids[i]}"]`);
      await button.focus(); // focus selects the card
      await expect(button).toBeFocused();
      const done = await doneCards(page);
      const n = await sampleCount(page);
      await page.evaluate((done) => {
        const p = (window as unknown as Win).__p;
        p.done = done;
        p.armed = true;
      }, done);
      await page.keyboard.press("x");
      await page.waitForFunction((n) => (window as unknown as Win).__p.samples.length > n, n);
      // Undone: the copy and the advance go together, and the series' card is back where it was.
      await page.keyboard.press(`${mod}+z`);
      await expect.poll(() => doneCards(page)).toBe(done);
      await expect(calendar(page).locator(`.card:not(.virtual) button[data-task-id="${ids[i]}"]`)).toHaveCount(1);
    }
    const samples = (await page.evaluate(() => (window as unknown as Win).__p.samples)).slice(WARMUP);
    const total = samples.map((s) => s.work + s.render);
    test.info().annotations.push({
      type: "x on a series card",
      description: `${fmt(total)}; work p95 ${p95(samples.map((s) => s.work)).toFixed(1)}, rendering step p95 ${p95(samples.map((s) => s.render)).toFixed(1)}`,
    });
    console.info(`x on a series card → completed copy painted: ${fmt(total)} (work p50 ${p50(samples.map((s) => s.work)).toFixed(1)}, rendering step p50 ${p50(samples.map((s) => s.render)).toFixed(1)})`);
    expect(samples).toHaveLength(TOGGLES);
    expect(p95(total)).toBeLessThanOrEqual(P95_MS);
  });
  test("with motion on, x keydown -> the next shown frame is at most one frame late (Event Timing)", async () => {
    test.setTimeout(180_000);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    try {
      const mod = await modKey(page);
      // Event Timing reports only events of at least 16 ms (never the faster ones) and cannot be read back later, so the
      // observer is on for the whole run. A listener that blocks for 60 ms on F9 proves it delivers entries here at all.
      await page.evaluate((frame) => {
        const w = window as unknown as { __et: { x: number[]; slow: number[]; entries: Array<{ at: number; duration: number }> } };
        w.__et = { x: [], slow: [], entries: [] };
        addEventListener(
          "keydown",
          (e) => {
            if (e.key === "x") w.__et.x.push(e.timeStamp);
            if (e.key === "F9") {
              w.__et.slow.push(e.timeStamp);
              const end = performance.now() + 60;
              while (performance.now() < end);
            }
          },
          true,
        );
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) if (e.name === "keydown") w.__et.entries.push({ at: e.startTime, duration: e.duration });
        }).observe({ type: "event", durationThreshold: frame } as PerformanceObserverInit);
      }, FRAME_MS);
      await page.keyboard.press("F9");
      await page.waitForTimeout(300);
      const slow = await page.evaluate(() => {
        const et = (window as unknown as { __et: { slow: number[]; entries: Array<{ at: number; duration: number }> } }).__et;
        return et.entries.filter((e) => et.slow.includes(e.at)).map((e) => e.duration);
      });
      expect(slow.length, "Event Timing delivers no entry for a 60 ms keydown: the guard is blind").toBe(1);
      expect(slow[0]).toBeGreaterThanOrEqual(56);

      for (let i = 0; i < WARMUP + TOGGLES; i++) {
        const button = calendar(page).locator(`.card:not(.virtual) button[data-task-id="${ids[i]}"]`);
        await button.focus();
        await expect(button).toBeFocused();
        const done = await doneCards(page);
        await page.keyboard.press("x");
        await expect.poll(() => doneCards(page)).toBeGreaterThan(done);
        await page.waitForTimeout(120); // the entry arrives after the frame that showed the change
        await page.keyboard.press(`${mod}+z`);
        await expect.poll(() => doneCards(page)).toBe(done);
        await expect(calendar(page).locator(`.card:not(.virtual) button[data-task-id="${ids[i]}"]`)).toHaveCount(1);
      }
      const { x, entries } = await page.evaluate(() => (window as unknown as { __et: { x: number[]; entries: Array<{ at: number; duration: number }> } }).__et);
      // An `x` with no entry took under 16 ms; one with an entry took its `duration` (a multiple of 8).
      const durations = x.slice(WARMUP).map((t) => entries.find((e) => e.at === t)?.duration ?? 0);
      expect(durations).toHaveLength(TOGGLES);
      const late = durations.filter((d) => d > FRAME_MS);
      test.info().annotations.push({ type: "x keydown, motion on", description: `n=${durations.length}, reported (>= 16 ms) ${durations.filter((d) => d > 0).length}, one frame late ${late.length}, max ${Math.max(...durations)} ms` });
      console.info(`x on a series card, motion on → Event Timing durations: ${durations.join(", ")} (0 = under 16 ms, not reported)`);
      expect(Math.max(...durations)).toBeLessThanOrEqual(MOTION_ON_MAX_MS);
    } finally {
      await page.emulateMedia({ reducedMotion: "reduce" });
    }
  });
});
