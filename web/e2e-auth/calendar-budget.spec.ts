import { expect, test, type Browser, type Page } from "@playwright/test";
import { reportFrameEnv } from "./budget-env";
import { routeUnsplashImages } from "./fake-unsplash";
import { addDays, BUDGET_COVER, blur, browserWeekStart, calendar, createAccount, devSeedSeries, devSeedWeek, leftDate, modKey, moveTimedTask, openAccountPage, openSettings, ribbon, ribbonState, seriesSlots, type CoverSeed, type TimedSlot } from "./session";
import { axisOf, hiddenWhole, IDENTITY, yAt, type TimeAxis } from "../src/lib/model/time-axis";

reportFrameEnv(test);

// The calendar's budgets on the real app (spec M3a §10.2; §9.1's frame criteria re-run on the real
// calendar): 500 timed tasks and 50 repeating series in the current week, bulk-seeded before
// bootstrap (`devSeedWeek` / `devSeedSeries`), in
// the production `dist/` build the `auth` project drives (ADR 0009), Chromium only (frame timing in
// headless WebKit is not trustworthy, §9.1). Frames are `requestAnimationFrame` deltas recorded in
// the page, as the drag budget does (`dnd-budget.spec.ts`); one-off costs are probes in the page,
// as the editor budget does (`editor-budget.spec.ts`). A failing budget is reported, never loosened.
// M5b: 50 timed series (`devSeedSeries`) share the week, so every figure is read with their current and upcoming cards drawn.
// Task covers (spec §11.2): one in eight of the 500 tasks carries a cover, 20 distinct photos (20 URLs, six fixture JPEGs
// served from this machine by `routeUnsplashImages`: no test reaches Unsplash), so every figure is read with the photos
// painted on the cards. The criteria are the same as without covers. `TP_BUDGET_COVERS=0` seeds none, for the comparison
// the report makes. A last test records the stress case, every task covered (a zoom and a scroll, not binding).
//   1. first calendar paint: from the store being ready to the first painted week ≤ 100 ms;
//   2. a 30-day scroll across the loaded week and the period jumps around it: no frame > 20 ms;
//      a far `t` (an instant jump) paints the week within the first-paint budget, then ≤ 20 ms;
//   3. a zoom 1 → 4 → the floor (the day fills the grid, ≥ 0.25): the first two frames ≤ 34 ms, every later one ≤ 20 ms (ruling G3),
//      and no card re-rendered;
//   4. a delta moving one card: the day re-laid out and painted ≤ 16 ms p95;
//   5. (M3b) a card dragged across the week (120 per-frame steps, 40 of them in the bottom and right
//      auto-scroll zones) and a resize of another card, by a real mouse: every frame ≤ 20 ms, no
//      store write and no mutation of any card but the source's during the drag;
//   6. (M3b) 40 drops, each moving a different card 3 hours: from `pointerup` to the card laid out at
//      its new `--start-min` plus the next frame's rendering step ≤ 16 ms p95.
// Hide the night (spec 2026-11-30 §10): each of 1–6 runs again with the night hidden, at the same criteria. The night is
// the default one, 23:00–07:00, turned on by ⌘K "Hide night hours" as a user would: it wraps midnight, so it is two
// strips (the most pieces a night has), and the cards wholly inside it (more than a quarter of the week's) are counted,
// not drawn. A case that places a card by its minute reads the place on that axis (`yAt`), and the cards it moves or
// drops stay clear of the night, so every case does the same work as with the night off. The load cases (1–3) run a
// third time with a short wrapped night, 23:30–00:30 (two pieces, set in Settings → Calendar after ⌘K): nearly every
// card is drawn, so the night's axis carries the same DOM load as off ("(a short night hidden)").

// One test at a time, in file order: frame timings must not share the machine with each other.
test.describe.configure({ mode: "default" });

const TASKS = 500;
const SERIES = 50; // M5b: repeating tasks in the same week, each with its current card and its upcoming ones
const MAX_FRAME_MS = 20;
const FIRST_PAINT_MS = 100;
const ZOOM_START_FRAMES = 2;
const ZOOM_START_MAX_FRAME_MS = 34;
const DELTA_P95_MS = 16;
const DRAG_FRAMES = 120;
const DRAG_ZONE_FRAMES = 40;
const DROP_P95_MS = 16;
const WIDTH = 1440;
const HEIGHT = 900;

type Win = Window & Record<string, unknown>;

/** Off, the default night (`true`) or a short night hidden (`"short"`). */
type Night = boolean | "short";
/** Off, then hidden: each binding case's two runs. */
const NIGHTS = [false, true] as const;
/** The load cases (first paint, jumps, zoom): off, the default night and a short one. */
const LOAD_NIGHTS = [false, true, "short"] as const;
/** The night the budgets hide: the default, 23:00–07:00, collapsed. */
const NIGHT_AXIS = axisOf({ hidden: true, start: 1380, end: 420 }, false);
/** The short night, 23:30–00:30: still wrapped (two pieces), nearly every card drawn. */
const SHORT_NIGHT = { start: 1410, end: 30 };
const SHORT_AXIS = axisOf({ hidden: true, ...SHORT_NIGHT }, false);
/** A case's name, marked when the night is hidden (the off names are the ones the budgets always had). */
const named = (name: string, night: Night) => (night === "short" ? `${name} (a short night hidden)` : night ? `${name} (the night hidden)` : name);
/** The slot is drawn on `axis` (not wholly inside a collapsed piece). */
const drawnOn = (axis: TimeAxis, s: TimedSlot) => hiddenWhole(axis, s.minute, s.minute + s.dur) === null;
/** The slot touches no piece of `axis` (always, with the night off). */
const clearOf = (axis: TimeAxis, s: TimedSlot) => axis.pieces.every((p) => s.minute >= p.to || s.minute + s.dur <= p.from);

const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!;
const p50 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const ms = (xs: number[]) => xs.map((x) => x.toFixed(1)).join(" ");

/**
 * A signed-in page at 1440 × 900 in Week with `TASKS` timed tasks and `SERIES` repeating ones (M5b: 50 timed series,
 * a fifth daily, two fifths weekly or fortnightly, two fifths monthly or yearly, their upcoming cards drawn) in the week on screen (the week
 * of today), all of them cards in the calendar and synced, `cover` of the tasks with a cover. Returns the week's first
 * ISO day and the seeded tasks.
 */
async function loadedWeek(browser: Browser, cover: CoverSeed | undefined = BUDGET_COVER, night: Night = false) {
  const account = await createAccount();
  let week = "";
  let tasks: Array<{ id: string } & TimedSlot> = [];
  const page = await openAccountPage(browser, account, {
    context: { viewport: { width: WIDTH, height: HEIGHT } },
    beforeGoto: async (context, p) => {
      await routeUnsplashImages(context);
      week = await browserWeekStart(p);
      tasks = await devSeedWeek(p, account, week, TASKS, cover);
      await devSeedSeries(p, account, week, SERIES);
    },
  });
  await blur(page);
  await expect.poll(() => leftDate(page)).toBe(week);
  const axis = night === "short" ? SHORT_AXIS : night ? NIGHT_AXIS : IDENTITY;
  if (night) await hideNight(page);
  if (night === "short") await shortNight(page);
  // Every card not wholly inside the night (all of them with it off).
  const drawn = tasks.filter((t) => drawnOn(axis, t)).length + seriesSlots(week, SERIES).filter((s) => drawnOn(axis, s)).length;
  await expect(calendar(page).locator(".card:not(.virtual)")).toHaveCount(drawn, { timeout: 30_000 });
  await expect(page.locator('[data-sync="synced"][data-pending="0"]')).toBeAttached();
  return { page, workspaceId: account.workspaceId, week, tasks, axis, drawn };
}

/** ⌘K "Hide night hours": the default night (23:00–07:00) collapses into its two strips. */
async function hideNight(page: Page) {
  await page.keyboard.press(`${await modKey(page)}+k`);
  const palette = page.locator('[data-overlay="palette"]');
  await palette.getByRole("combobox", { name: "Search or run a command" }).fill("Hide night hours");
  await palette.getByRole("option", { name: /^Hide night hours/ }).click();
  await expect(palette).toHaveCount(0);
  await expect(ribbon(page).locator(".body")).toHaveClass(/(^|\s)night(\s|$)/);
  await expect(calendar(page).locator("[data-night-strip]")).toHaveCount(2);
}

/** Settings → Calendar: the night's range set to the short one (23:30–00:30), its two strips still drawn. */
async function shortNight(page: Page) {
  await openSettings(page, "Calendar");
  const time = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
  for (const [label, minute] of [["From", SHORT_NIGHT.start], ["To", SHORT_NIGHT.end]] as const) {
    const field = page.getByRole("combobox", { name: label, exact: true });
    await field.fill(time(minute));
    await field.press("Enter");
  }
  await page.getByRole("button", { name: "Close" }).click();
  const body = ribbon(page).locator(".body");
  await expect.poll(() => body.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--vis-min"))).toBe(String(1440 - 60));
  await expect(body).toHaveClass(/(^|\s)night(\s|$)/);
  await expect(calendar(page).locator("[data-night-strip]")).toHaveCount(2);
}

/** Scrolls the grid so `minute` (on `axis`, at the body's px per minute) is `above` px under the top of the scroller. */
async function scrollToMinute(page: Page, axis: TimeAxis, minute: number, above = 150) {
  const px = await ribbon(page).evaluate((el) => parseFloat(el.querySelector<HTMLElement>(".body")!.style.getPropertyValue("--px-per-min") || "1"));
  await ribbon(page).evaluate((el, top) => (el.scrollTop = top), Math.max(0, yAt(axis, minute, px) - above));
}

/** Records `requestAnimationFrame` deltas in the page from the next frame on, until `stopFrames`. */
async function startFrames(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as Win;
    const deltas: number[] = [];
    w.__deltas = deltas;
    w.__recording = true;
    let last: number | undefined;
    const tick = (t: number) => {
      if (!w.__recording) return;
      if (last !== undefined) deltas.push(t - last);
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

const stopFrames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as Win;
    w.__recording = false;
    return w.__deltas as number[];
  });

/** Tracks the ribbon's last scroll event, for `quiet`. */
async function watchScroll(page: Page) {
  await ribbon(page).evaluate((el) => {
    const w = window as unknown as Win;
    w.__lastScroll = performance.now();
    el.addEventListener("scroll", () => (w.__lastScroll = performance.now()));
  });
}

/**
 * Waits until the ribbon has not scrolled for 300 ms since the call or its last scroll event (it
 * rests 150 ms after a scroll; a smooth jump may start a frame or two after the key).
 */
async function quiet(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as Win;
    w.__lastScroll = Math.max(w.__lastScroll as number, performance.now());
  });
  await expect
    .poll(() => page.evaluate(() => performance.now() - ((window as unknown as Win).__lastScroll as number)), { timeout: 10_000, intervals: [50] })
    .toBeGreaterThanOrEqual(300);
}

/** Runs `act` (a key press, a scroll) and returns the frames from just before it until the ribbon is quiet. */
async function framesOf(page: Page, act: () => Promise<void>) {
  await startFrames(page);
  await act();
  await quiet(page);
  return stopFrames(page);
}

/**
 * Ctrl+wheel steps of ±4 (a pinch's size), one per frame, at the middle of the grid: 1 → 4 → the floor (the ribbon's
 * smallest px/min: the day fills the grid). Returns the frame deltas, the number of mutations under the grid that touch a
 * card (the now line may tick meanwhile), the final scale and the floor.
 */
function zoomRun(page: Page) {
  return ribbon(page).evaluate(async (el) => {
    const body = el.querySelector<HTMLElement>(".body")!;
    const grid = el.querySelector(".grid")!;
    const px = () => parseFloat(body.style.getPropertyValue("--px-per-min") || "1");
    const touchesCard = (r: MutationRecord) =>
      (r.target instanceof Element && r.target.closest(".card") !== null) ||
      [...r.addedNodes, ...r.removedNodes].some((n) => n instanceof Element && (n.matches(".card") || n.querySelector(".card") !== null));
    let cardMutations = 0;
    const observer = new MutationObserver((rs) => (cardMutations += rs.filter(touchesCard).length));
    observer.observe(grid, { subtree: true, childList: true, attributes: true, characterData: true });
    const box = el.getBoundingClientRect();
    const wheel = (deltaY: number) =>
      el.dispatchEvent(
        new WheelEvent("wheel", { deltaY, ctrlKey: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, bubbles: true, cancelable: true }),
      );
    const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
    const deltas: number[] = [];
    let last: number | undefined;
    let on = true;
    const tick = (t: number) => {
      if (!on) return;
      if (last !== undefined) deltas.push(t - last);
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    while (px() < 4) {
      wheel(-4);
      await frame();
    }
    // Out until the scale stops falling: the floor.
    for (let was = Infinity; px() < was; ) {
      was = px();
      wheel(4);
      await frame();
    }
    await frame();
    await frame();
    on = false;
    await new Promise((r) => setTimeout(r, 400)); // the zoom's end (300 ms) is persisted: no card changes then either
    observer.disconnect();
    // The day fills the grid: a collapsed night's strips keep their height, its visible minutes share the rest.
    const strips = Number(body.style.getPropertyValue("--strips") || 0) * (parseFloat(getComputedStyle(body).getPropertyValue("--night-strip")) || 0);
    return { deltas, cardMutations, px: px(), floor: Math.max(0.25, (el.clientHeight - body.offsetTop - strips) / Number(body.style.getPropertyValue("--vis-min") || 1440)) };
  });
}

for (const night of LOAD_NIGHTS)
test(named("first calendar paint: from the store being ready to the painted week of 500 tasks within 100 ms", night), async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, drawn } = await loadedWeek(browser, BUDGET_COVER, night);

  // Installed before the app's scripts on every load. "Store ready": the store's data has come out
  // of IndexedDB (the success of the last `getAll` of the engine's hydration, `entities` then
  // `outbox`); the engine decodes it and fills the store in that same task, then the calendar
  // renders. This start is earlier than the store being filled, so the reading is an upper bound.
  // "Painted": the first frame with every seeded card in the DOM, past its rendering step (a message
  // posted from its `requestAnimationFrame` runs after the frame's style, layout and paint).
  await page.addInitScript((expected: number) => {
    const w = window as unknown as Win;
    const p: Record<string, number> = {};
    w.__paint = p;
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args: Parameters<typeof getAll>) {
      const req = getAll.apply(this, args);
      if (this.name === "outbox") req.addEventListener("success", () => (p.loaded = performance.now()));
      return req;
    };
    new MutationObserver((_, obs) => {
      if (p.loaded === undefined || document.querySelectorAll(".ribbon .card").length < expected) return;
      obs.disconnect();
      p.dom = performance.now();
      requestAnimationFrame(() => {
        p.frame = performance.now();
        const ch = new MessageChannel();
        ch.port1.onmessage = () => (p.painted = performance.now());
        ch.port2.postMessage(0);
      });
    }).observe(document, { childList: true, subtree: true }); // no element exists yet
  }, drawn);

  const WARMUP = 1;
  const LOADS = 6;
  const samples: Array<Record<string, number>> = [];
  for (let i = 0; i < WARMUP + LOADS; i++) {
    await page.reload();
    await page.waitForFunction(() => ((window as unknown as Win).__paint as Record<string, number>).painted !== undefined);
    const p = await page.evaluate(() => (window as unknown as Win).__paint as Record<string, number>);
    if (i >= WARMUP) samples.push(p);
    await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  }
  const total = samples.map((p) => p.painted! - p.loaded!);
  const script = samples.map((p) => p.dom! - p.loaded!);
  const render = samples.map((p) => p.painted! - p.frame!);
  const description = `${LOADS} loads: ready → painted [${ms(total)}] ms; ready → cards in the DOM [${ms(script)}]; the frame's rendering step [${ms(render)}]`;
  test.info().annotations.push({ type: named("first calendar paint", night), description });
  console.info(`${named("first calendar paint", night)}: ${description}`);
  expect(Math.max(...total)).toBeLessThanOrEqual(FIRST_PAINT_MS);
  await page.context().close();
});

for (const night of LOAD_NIGHTS)
test(named("a 30-day scroll across the week of 500 tasks and the period jumps around it keep every frame within 20 ms", night), async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, week } = await loadedWeek(browser, BUDGET_COVER, night);
  await watchScroll(page);

  // Three weeks back: the loaded week is out of the rendered window (the visible week ± a week).
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await quiet(page);
  expect(await leftDate(page)).toBe(addDays(week, -21));

  // 30⅓ days to the right in 120 frames (one step a frame, as the ribbon budget harness does): the
  // loaded week's columns enter the window one by one, cross the screen and leave it; the rest
  // settles on the nearest day edge (its frames count).
  const scroll = await framesOf(page, () =>
    ribbon(page).evaluate(async (el) => {
      // The days area's width over its columns (ADR 0075: a fraction of a px).
      const canvas = el.querySelector<HTMLElement>(".canvas")!;
      const colW = parseFloat(canvas.querySelector<HTMLElement>(".days")!.style.width) / parseFloat(canvas.style.getPropertyValue("--canvas-days"));
      const dx = 30 * colW + colW / 3;
      const steps = 120;
      let carry = 0;
      for (let i = 0; i < steps; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const want = el.scrollLeft + dx / steps + carry;
        el.scrollLeft = want;
        carry = want - el.scrollLeft;
      }
    }),
  );
  expect(await leftDate(page)).toBe(addDays(week, 9));

  // `t` from 9 days away: a smooth jump back onto the loaded week (within 4 periods: its path is
  // pinned into the window first); then `→`, a period jump off it.
  const today = await framesOf(page, () => page.keyboard.press("t"));
  expect(await leftDate(page)).toBe(week);
  const next = await framesOf(page, () => page.keyboard.press("ArrowRight"));
  expect(await leftDate(page)).toBe(addDays(week, 7));
  const prev = await framesOf(page, () => page.keyboard.press("ArrowLeft"));
  expect(await leftDate(page)).toBe(week);

  const slow = (xs: number[]) => xs.flatMap((d, i) => (d > MAX_FRAME_MS ? [`#${i} ${d.toFixed(1)}`] : [])).join(", ");
  const description =
    `scroll: ${scroll.length} frames, max ${Math.max(...scroll).toFixed(1)} ms, over 20 [${slow(scroll)}]; ` +
    `t (smooth, 9 days): max ${Math.max(...today).toFixed(1)} of ${today.length} [${slow(today)}]; ` +
    `→: max ${Math.max(...next).toFixed(1)} of ${next.length} [${slow(next)}]; ` +
    `←: max ${Math.max(...prev).toFixed(1)} of ${prev.length} [${slow(prev)}]`;
  test.info().annotations.push({ type: named("scroll and jump frames", night), description });
  console.info(`${named("scroll and jumps", night)}: ${description}`);
  expect(scroll.length).toBeGreaterThan(100);
  expect(Math.max(...scroll, ...today, ...next, ...prev)).toBeLessThanOrEqual(MAX_FRAME_MS);
  await page.context().close();
});

for (const night of LOAD_NIGHTS)
test(named("`t` from 5 weeks away paints the week of 500 tasks within the first-paint budget, then fills in at ≤ 20 ms a frame", night), async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, week } = await loadedWeek(browser, BUDGET_COVER, night);
  await watchScroll(page);
  // An instant jump (farther than 4 periods) replaces the window: the ribbon paints the visible week
  // first, then grows the buffers a day a side per frame. Painting a week that was not rendered is
  // the first paint's work, so its first two frames (the jump, and the first growth step with the
  // browser's scroll handling) are held to that budget, every later frame to the frame budget
  // (ruling P20, decided in Task 12; the same rule as `Calendar.budget.browser.test.ts`).
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await quiet(page);
  expect(await leftDate(page)).toBe(addDays(week, 35));
  const far = await framesOf(page, () => page.keyboard.press("t"));
  expect(await leftDate(page)).toBe(week);
  // The window filled in: the visible week and a week on each side.
  await expect(calendar(page).locator(".day[data-date]")).toHaveCount(21);

  const description = `${far.length} frames: first two [${ms(far.slice(0, 2))}], later max ${Math.max(...far.slice(2)).toFixed(1)} ms`;
  test.info().annotations.push({ type: named("far t frames", night), description });
  console.info(`${named("far t", night)}: ${description}`);
  expect(Math.max(...far.slice(0, 2))).toBeLessThanOrEqual(FIRST_PAINT_MS);
  expect(Math.max(...far.slice(2))).toBeLessThanOrEqual(MAX_FRAME_MS);
  await page.context().close();
});

for (const night of LOAD_NIGHTS)
test(named("a zoom 1 → 4 → the floor over the week of 500 tasks keeps the G3 frame rule and re-renders no card", night), async ({ browser }) => {
  test.setTimeout(180_000);
  const { page } = await loadedWeek(browser, BUDGET_COVER, night);
  await watchScroll(page);
  await quiet(page);

  const result = await zoomRun(page);

  const { deltas } = result;
  const later = deltas.slice(ZOOM_START_FRAMES);
  const slow = later.flatMap((d, i) => (d > MAX_FRAME_MS ? [`#${i + ZOOM_START_FRAMES} ${d.toFixed(1)}`] : []));
  const description = `${deltas.length} frames: first ${ZOOM_START_FRAMES} [${ms(deltas.slice(0, ZOOM_START_FRAMES))}], later max ${Math.max(...later).toFixed(1)} ms, over 20 [${slow.join(", ")}], p50 ${p50(deltas).toFixed(1)}; ${result.cardMutations} card mutations`;
  test.info().annotations.push({ type: named("zoom frames", night), description });
  console.info(`${named("zoom", night)}: ${description}`);
  expect(result.px).toBeCloseTo(result.floor, 5);
  expect(deltas.length).toBeGreaterThan(60);
  expect(result.cardMutations).toBe(0);
  expect(Math.max(...deltas.slice(0, ZOOM_START_FRAMES))).toBeLessThanOrEqual(ZOOM_START_MAX_FRAME_MS);
  expect(Math.max(...later)).toBeLessThanOrEqual(MAX_FRAME_MS);
  await page.context().close();
});

for (const night of NIGHTS)
test(named("a delta moving one card re-lays out and paints its day within 16 ms (p95)", night), async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, workspaceId, tasks, axis, drawn } = await loadedWeek(browser, BUDGET_COVER, night);

  // The probe, from the arrival of a WebSocket message (a listener added when the socket is
  // created, so it runs before the engine's) to the moved card in the DOM at its new start and laid
  // out (a `MutationObserver` callback right after the DOM change forces the layout): the
  // main-thread cost of the delta, the store, the day's re-derivation and its layout. Plus the
  // rendering step of the next frame (a message posted from its `requestAnimationFrame` runs after
  // its style, layout and paint). Left out: the vsync wait between the two, which is not work.
  await page.addInitScript(() => {
    const w = window as unknown as Win;
    w.__msgAt = 0;
    const Native = WebSocket;
    window.WebSocket = class extends Native {
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args);
        this.addEventListener("message", () => (w.__msgAt = performance.now()));
      }
    };
  });
  await page.reload();
  await expect(calendar(page).locator(".card:not(.virtual)")).toHaveCount(drawn);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  await page.evaluate(() => {
    const w = window as unknown as Win;
    const samples: Array<{ work: number; render: number }> = [];
    w.__samples = samples;
    w.__expect = null;
    new MutationObserver(() => {
      const want = w.__expect as { id: string; start: string } | null;
      if (!want) return;
      const card = document.querySelector(`.ribbon button[data-task-id="${want.id}"]`)?.closest<HTMLElement>(".card");
      if (!card || card.style.getPropertyValue("--start-min") !== want.start) return;
      w.__expect = null;
      void card.offsetTop; // style and layout of everything changed so far
      const work = performance.now() - (w.__msgAt as number);
      requestAnimationFrame(() => {
        const frame = performance.now();
        const ch = new MessageChannel();
        ch.port1.onmessage = () => samples.push({ work, render: performance.now() - frame });
        ch.port2.postMessage(0);
      });
    }).observe(document.querySelector(".ribbon")!, { subtree: true, childList: true, attributes: true });
  });

  const WARMUP = 3;
  const MOVES = 40;
  // Moved 3 hours later on its day (wrapping), so its start always changes; with the night hidden only cards drawn before
  // and after the move (with it off, every card).
  const later = (t: TimedSlot): TimedSlot => ({ date: t.date, minute: (t.minute + 180) % (24 * 60 - 60), dur: t.dur });
  const movable = tasks.filter((t) => drawnOn(axis, t) && drawnOn(axis, later(t)));
  for (let i = 0; i < WARMUP + MOVES; i++) {
    // A different card each time (37 is prime to 500), round the week.
    const t = movable[(i * 37) % movable.length]!;
    const minute = later(t).minute;
    const slot: TimedSlot = { date: t.date, minute, dur: t.dur };
    await page.evaluate((want) => ((window as unknown as Win).__expect = want), { id: t.id, start: String(minute) });
    await moveTimedTask(page, workspaceId, t.id, slot);
    await page.waitForFunction((n) => ((window as unknown as Win).__samples as unknown[]).length >= n, i + 1);
  }
  const samples = (await page.evaluate(() => (window as unknown as Win).__samples as Array<{ work: number; render: number }>)).slice(WARMUP);
  const total = samples.map((s) => s.work + s.render);
  const fmt = (xs: number[]) => `p50 ${p50(xs).toFixed(1)}, p95 ${p95(xs).toFixed(1)}, max ${Math.max(...xs).toFixed(1)}`;
  const description = `${MOVES} moves: total ${fmt(total)} ms; delta → laid out ${fmt(samples.map((s) => s.work))}; rendering step ${fmt(samples.map((s) => s.render))}`;
  test.info().annotations.push({ type: named("delta budget", night), description });
  console.info(`${named("delta", night)}: ${description}`);
  expect(p95(total)).toBeLessThanOrEqual(DELTA_P95_MS);
  await page.context().close();
});

// ---- M3b: drag and commit on the real app -------------------------------------------------------

/** The card of task `id`. */
const cardOf = (page: Page, id: string) => calendar(page).locator(".card").filter({ has: page.locator(`button[data-task-id="${id}"]`) });

/** One frame: the page has run a `requestAnimationFrame` since the call. */
const nextFrame = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));

/**
 * Counts, from now on, every write to the sync engine's IndexedDB stores `entities` and `outbox`: every
 * store write and every mutation is persisted there, the engine's buffer flushing at the next frame
 * (`persistence.ts` `Buffered.#schedule`), so a reading is taken a frame or two after the act. The
 * WebSocket's frames are not counted: the transport pings every 25 s whatever the user does.
 * `writes()` reads the count.
 */
async function countWrites(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as Win;
    w.__writes = 0;
    const proto = IDBObjectStore.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const method of ["put", "add", "delete", "clear"]) {
      const native = proto[method]!;
      proto[method] = function (this: IDBObjectStore, ...args: unknown[]) {
        if (this.name === "entities" || this.name === "outbox") (w.__writes as number)++;
        return native.apply(this, args);
      };
    }
  });
  return () => page.evaluate(() => (window as unknown as Win).__writes as number);
}

/** Waits until the engine is idle: synced with zero pending mutations, flushed past the next frame, and no store write for 150 ms. */
async function settled(page: Page, writes: () => Promise<number>) {
  await expect(page.locator('[data-sync="synced"][data-pending="0"]')).toBeAttached();
  await nextFrame(page);
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = await writes();
        const same = now === last;
        last = now;
        return same;
      },
      { timeout: 10_000, intervals: [150] },
    )
    .toBe(true);
  await nextFrame(page);
}

/**
 * A point on the card of task `id` where a press reaches the card's button (an overlapping card or
 * its checkbox may cover the middle): `at` is "body" (the middle of its height) or "bottom" (2 px
 * above its bottom edge, in the resize zone). Undefined when the card is not fully on screen there.
 */
async function pressPoint(page: Page, id: string, at: "body" | "bottom"): Promise<{ x: number; y: number } | undefined> {
  const box = await cardOf(page, id).boundingBox();
  const view = await ribbon(page).boundingBox();
  if (!box || !view) return undefined;
  const y = at === "body" ? box.y + box.height / 2 : box.y + box.height - 2;
  for (const x of [box.x + box.width - 8, box.x + box.width / 2]) {
    if (x < box.x + 2 || x > view.x + view.width - 60 || y < view.y + 160 || y > view.y + view.height - 60) continue;
    const hit = await page.evaluate(([px, py]) => document.elementFromPoint(px!, py!)?.closest<HTMLElement>("[data-task-id]")?.dataset.taskId, [x, y]);
    if (hit === id) return { x, y };
  }
  return undefined;
}

/**
 * What the drag is allowed to touch: records every mutation under the ribbon that is NOT the source
 * task's card (its own class, the ghost's overlays and the empty days a scroll renders excepted: a
 * record counts when its target is inside another task's card or bar, or a node it adds or removes
 * is or contains one; a whole day column (`.column`) added or removed by the scroll is excepted too: with the series seed it holds
 * their upcoming cards). Read with `cardMutations`.
 */
async function watchCards(page: Page, source: string) {
  await page.evaluate((source) => {
    const w = window as unknown as Win;
    const others: string[] = [];
    w.__others = others;
    const ownerOf = (n: Node): string | undefined => {
      const el = n instanceof Element ? n : n.parentElement;
      return el?.closest(".card, .bar")?.querySelector<HTMLElement>("[data-task-id]")?.dataset.taskId;
    };
    const idsIn = (n: Node): string[] => {
      if (!(n instanceof Element)) return [];
      const cards = n.matches(".card, .bar") ? [n, ...n.querySelectorAll(".card, .bar")] : [...n.querySelectorAll(".card, .bar")];
      return cards.map((c) => c.querySelector<HTMLElement>("[data-task-id]")?.dataset.taskId ?? "?");
    };
    const fresh = new WeakSet<Element>(); // the day columns (`.column`) a scroll rendered during the drag
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.target instanceof Element && r.target.closest(".overlay, .ghost")) continue;
        const day = r.target instanceof Element ? r.target.closest(".column") : null;
        if (day !== null && fresh.has(day)) continue; // its cards are filled in after it is attached
        const owner = ownerOf(r.target);
        if (owner !== undefined && owner !== source) others.push(`${r.type} ${r.attributeName ?? ""} in ${owner}`);
        for (const n of [...r.addedNodes, ...r.removedNodes]) {
          // A whole day column a scroll renders or drops (M5b: it holds the series' upcoming cards) touches no card on screen.
          if (n instanceof Element && n.matches(".column")) {
            fresh.add(n);
            continue;
          }
          for (const id of idsIn(n)) if (id !== source) others.push(`${r.type} of ${id}`);
        }
      }
    });
    observer.observe(document.querySelector(".ribbon")!, { subtree: true, childList: true, attributes: true, characterData: true });
    w.__observer = observer;
  }, source);
  return async () =>
    page.evaluate(() => {
      const w = window as unknown as Win;
      (w.__observer as MutationObserver).takeRecords(); // none pending: every callback has run
      (w.__observer as MutationObserver).disconnect();
      return w.__others as string[];
    });
}

/** The card's day (ISO), `--start-min` and `--dur-min` now. */
const placeOf = (page: Page, id: string) =>
  cardOf(page, id).evaluate((el) => ({
    date: el.closest<HTMLElement>(".day")?.dataset.date,
    start: (el as HTMLElement).style.getPropertyValue("--start-min"),
    dur: (el as HTMLElement).style.getPropertyValue("--dur-min"),
  }));

/**
 * Presses at `from`, moves 6 px along the gesture's own direction (past the 4 px threshold and, for a
 * resize zone, on its axis), then returns the instrumented drag: `step(x, y)` is one pointer move
 * and the next frame; `stop()` ends the frame recording and the counters (before the release) and
 * returns what they saw; `release()` lets go.
 */
async function startGesture(page: Page, source: string, from: { x: number; y: number }, along: { dx: number; dy: number }, writes: () => Promise<number>) {
  const len = Math.hypot(along.dx, along.dy) || 1;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + (6 * along.dx) / len, from.y + (6 * along.dy) / len, { steps: 2 });
  await expect(calendar(page).locator(".overlay .ghost")).toHaveCount(1);
  await expect(calendar(page).locator(".card.source")).toHaveCount(1);
  await nextFrame(page);
  const writesBefore = await writes();
  const others = await watchCards(page, source);
  await startFrames(page);
  return {
    step: async (x: number, y: number) => {
      await page.mouse.move(x, y);
      await nextFrame(page);
    },
    async stop() {
      const deltas = await stopFrames(page);
      await nextFrame(page); // a write queued by the last step is flushed to IndexedDB by the next frame
      await nextFrame(page);
      return { deltas, others: await others(), writes: (await writes()) - writesBefore };
    },
    release: () => page.mouse.up(),
  };
}

for (const night of NIGHTS)
test(named("a card dragged across the week into the auto-scroll zones and another card resized keep every frame within 20 ms and write no store or other card", night), async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, tasks, axis } = await loadedWeek(browser, BUDGET_COVER, night);
  const writes = await countWrites(page);
  const view = (await ribbon(page).boundingBox())!;
  const colW = (await ribbonState(page)).colW;
  const slow = (xs: number[]) => xs.flatMap((d, i) => (d > MAX_FRAME_MS ? [`#${i} ${d.toFixed(1)}`] : [])).join(", ");
  const pick = async (accept: (t: (typeof tasks)[number]) => boolean, at: "body" | "bottom") => {
    // Scrolled so the card is 150 px under the top of the grid, with room to move.
    for (const t of tasks.filter(accept)) {
      await scrollToMinute(page, axis, t.minute);
      await nextFrame(page);
      const point = await pressPoint(page, t.id, at);
      if (point) return { t, point };
    }
    throw new Error("no card to press");
  };

  // Resize: a card's bottom edge down 120 px (two hours) in 60 frames, the first six px on its axis (clear of the night).
  const rs = await pick((t) => t.dur >= 45 && t.date === addDays(tasks[0]!.date, 2) && t.minute > 300 && t.minute < 900 && clearOf(axis, { ...t, dur: t.dur + 120 }), "bottom");
  const before = await placeOf(page, rs.t.id);
  const resize = await startGesture(page, rs.t.id, rs.point, { dx: 0, dy: 1 }, writes);
  for (let i = 1; i <= 60; i++) await resize.step(rs.point.x, rs.point.y + 6 + 2 * i);
  const resized = await resize.stop();
  const idle = await writes();
  await resize.release();
  await expect.poll(async () => (await placeOf(page, rs.t.id)).dur).not.toBe(before.dur);
  await settled(page, writes);
  expect(await writes(), "the counters see the drop's own writes").toBeGreaterThan(idle);

  // Move: a card from the first day across the whole week and into the bottom-right corner, where
  // the last 40 frames sit in both auto-scroll zones (40 px from the edges, the pointer 20 px in).
  const mv = await pick((t) => t.dur >= 45 && t.date === tasks[0]!.date && t.minute > 300 && t.minute < 700 && clearOf(axis, t), "body");
  const origin = await placeOf(page, mv.t.id);
  const scrollBefore = await ribbon(page).evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop }));
  // With the night hidden the auto-scroll reaches the day's end, whose last 24 px are the 23:00 strip: the pointer rests
  // 32 px in (still in the 40 px zone), above the strip, so no hold opens the night under the frames measured.
  const corner = { x: view.x + view.width - 20, y: view.y + view.height - (night ? 32 : 20) };
  const move = await startGesture(page, mv.t.id, mv.point, { dx: 1, dy: 0 }, writes);
  const travel = DRAG_FRAMES - DRAG_ZONE_FRAMES;
  for (let i = 1; i <= travel; i++) await move.step(mv.point.x + 6 + ((corner.x - mv.point.x - 6) * i) / travel, mv.point.y + ((corner.y - mv.point.y) * i) / travel);
  for (let i = 0; i < DRAG_ZONE_FRAMES; i++) await move.step(corner.x - (i % 2), corner.y - (i % 2)); // a 1 px wobble: a real move each frame
  const scrolled = await ribbon(page).evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop }));
  const dragged = await move.stop();
  await move.release();
  await expect.poll(() => placeOf(page, mv.t.id)).not.toEqual(origin);
  await settled(page, writes);

  const fmt = (r: { deltas: number[]; others: string[]; writes: number }) =>
    `${r.deltas.length} frames, max ${Math.max(...r.deltas).toFixed(1)} ms, p50 ${p50(r.deltas).toFixed(1)}, over 20 [${slow(r.deltas)}]; ${r.writes} store writes, ${r.others.length} other-card mutations`;
  const description = `resize: ${fmt(resized)}; move: ${fmt(dragged)}, ribbon scrolled ${Math.round(scrolled.left - scrollBefore.left)} px right and ${Math.round(scrolled.top - scrollBefore.top)} px down`;
  test.info().annotations.push({ type: named("drag frames", night), description });
  console.info(`${named("drag", night)}: ${description}`);
  // The drags were real: the auto-scroll ran on both axes, over more than a column.
  expect(scrolled.left - scrollBefore.left).toBeGreaterThan(colW);
  expect(scrolled.top - scrollBefore.top).toBeGreaterThan(100);
  expect(resized.deltas.length).toBeGreaterThan(50);
  expect(dragged.deltas.length).toBeGreaterThan(DRAG_FRAMES - 10);
  expect(Math.max(...resized.deltas, ...dragged.deltas)).toBeLessThanOrEqual(MAX_FRAME_MS);
  expect(resized.writes).toBe(0);
  expect(dragged.writes).toBe(0);
  expect(resized.others).toEqual([]);
  expect(dragged.others).toEqual([]);
  await page.context().close();
});

for (const night of NIGHTS)
test(named("a drop moving a card 3 hours lays it out at its new start within 16 ms of the pointerup (p95)", night), async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, tasks, axis } = await loadedWeek(browser, BUDGET_COVER, night);
  const writes = await countWrites(page);

  // The probe, from the `pointerup` (a window capture listener: the first to run) to the moved card
  // laid out at its new `--start-min` (a `MutationObserver` callback right after the DOM change; the
  // style read forces the layout), plus the next frame's rendering step, from that frame's first
  // `requestAnimationFrame` callback (registered in the `pointerup` listener, before the drop's
  // command queues the engine's persistence flush for the same frame) to a message posted from it
  // (which runs after the frame's rAF callbacks, style, layout and paint). Left out: the vsync wait
  // between the two, which is not work. The layout the observer forces is the frame's own, done
  // earlier: the rendering step then has less of it, and the sum counts it once.
  await page.evaluate(() => {
    const w = window as unknown as Win;
    const samples: Array<{ from: string; start: string; work: number; render: number }> = [];
    w.__samples = samples;
    w.__expect = null;
    type Drop = { upAt: number; from?: string; start?: string; work?: number; render?: number };
    let drop: Drop | undefined;
    const done = (d: Drop) => {
      if (d.work === undefined || d.render === undefined || d !== drop) return;
      samples.push({ from: d.from!, start: d.start!, work: d.work, render: d.render });
    };
    // The first listener of the `pointerup` (the controller's is added at the press, after it): the
    // stamp, and the frame's first `requestAnimationFrame` callback, registered before the drop's
    // command queues the engine's flush (`Buffered.#schedule`), so that flush, the frame's style,
    // layout and paint all fall between this stamp and the message posted from it.
    window.addEventListener(
      "pointerup",
      () => {
        if (!w.__expect) return;
        const d: Drop = (drop = { upAt: performance.now() });
        requestAnimationFrame(() => {
          const frame = performance.now();
          const ch = new MessageChannel();
          ch.port1.onmessage = () => {
            d.render = performance.now() - frame;
            done(d);
          };
          ch.port2.postMessage(0);
        });
      },
      true,
    );
    new MutationObserver(() => {
      const want = w.__expect as { id: string; from: string } | null;
      const d = drop;
      if (!want || !d) return;
      const card = document.querySelector(`.ribbon button[data-task-id="${want.id}"]`)?.closest<HTMLElement>(".card");
      if (!card || card.style.getPropertyValue("--start-min") === want.from) return;
      w.__expect = null;
      d.from = want.from;
      d.start = card.style.getPropertyValue("--start-min");
      void card.offsetTop; // the frame's own style and layout, done now: the card is laid out here
      d.work = performance.now() - d.upAt;
      done(d);
    }).observe(document.querySelector(".ribbon")!, { subtree: true, childList: true, attributes: true });
  });

  const WARMUP = 3;
  const MOVES = 40;
  const mod = await modKey(page);
  const view = (await ribbon(page).boundingBox())!;
  const used = new Set<string>();
  for (let i = 0; i < WARMUP + MOVES; i++) {
    // A different card each time (stepping 37 round the 500), one the drop can move 3 hours later on
    // its day, with the card and its target on screen.
    await settled(page, writes); // the last drop's ack has re-laid out its day: the next press point is read after
    let found: { id: string; point: { x: number; y: number } } | undefined;
    for (let k = 0; k < tasks.length && !found; k++) {
      const t = tasks[(i * 37 + k) % tasks.length]!;
      // With the night hidden, a card whose path stays clear of it (the pointer's 180 px are 3 hours there).
      if (used.has(t.id) || t.minute + t.dur + 180 > 24 * 60 || t.dur < 30 || !clearOf(axis, { ...t, dur: t.dur + 180 })) continue;
      await scrollToMinute(page, axis, t.minute);
      await nextFrame(page);
      const point = await pressPoint(page, t.id, "body");
      if (point && point.y + 180 < view.y + view.height - 60) found = { id: t.id, point };
    }
    expect(found, "a card to move").toBeDefined();
    const { id, point } = found!;
    used.add(id);
    const from = (await placeOf(page, id)).start;
    await page.evaluate((want) => ((window as unknown as Win).__expect = want), { id, from });
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    // The 1-minute step: 180 px at 1 px a minute is exactly 3 hours (the 15-minute snap would round the start).
    // ⌘ / Ctrl held after the press (ADR 0025: at the press it selects; ⌥ would copy).
    await page.keyboard.down(mod);
    await page.mouse.move(point.x, point.y + 6, { steps: 2 });
    await page.mouse.move(point.x, point.y + 180, { steps: 12 });
    await nextFrame(page);
    await page.mouse.up();
    // A drop that never lands names itself (a stale press point once made a draft instead).
    const landed = () => page.evaluate(() => ((window as unknown as Win).__samples as unknown[]).length);
    await expect.poll(landed, { timeout: 10_000, message: `drop ${i} of task ${id} from minute ${from}, pressed at ${JSON.stringify(point)}` }).toBeGreaterThanOrEqual(i + 1);
    await page.keyboard.up(mod);
  }
  const all = await page.evaluate(() => (window as unknown as Win).__samples as Array<{ from: string; start: string; work: number; render: number }>);
  // Every drop moved its card by exactly 3 hours: the pointer went down 180 px at 1 px a minute.
  expect(all.map((s) => Number(s.start) - Number(s.from))).toEqual(all.map(() => 180));
  const samples = all.slice(WARMUP);
  const total = samples.map((s) => s.work + s.render);
  const fmt = (xs: number[]) => `p50 ${p50(xs).toFixed(1)}, p95 ${p95(xs).toFixed(1)}, max ${Math.max(...xs).toFixed(1)}`;
  const description = `${MOVES} drops: total ${fmt(total)} ms; pointerup → laid out ${fmt(samples.map((s) => s.work))}; rendering step ${fmt(samples.map((s) => s.render))}`;
  test.info().annotations.push({ type: named("commit budget", night), description });
  console.info(`${named("commit", night)}: ${description}`);
  expect(samples.length).toBe(MOVES);
  expect(p95(total)).toBeLessThanOrEqual(DROP_P95_MS);
  await page.context().close();
});

// Stress, not binding (task cover spec §11.2): every one of the 500 tasks covered (the 50 series carry none), 20 photos. The
// figures are recorded for the report; the lever, if real use drops zoom frames, is `background-size: 100% auto`.
test("stress (recorded, not binding): every task of the week covered, a zoom 1 → 4 → the floor and a 30-day scroll", async ({ browser }) => {
  test.setTimeout(180_000);
  const { page } = await loadedWeek(browser, { every: 1, photos: 20 });
  await expect(calendar(page).locator(".card.cover")).toHaveCount(TASKS, { timeout: 30_000 });
  await watchScroll(page);
  await quiet(page);

  const zoom = await zoomRun(page);
  const later = zoom.deltas.slice(ZOOM_START_FRAMES);
  const slow = (xs: number[]) => xs.filter((d) => d > MAX_FRAME_MS).length;
  const scroll = await framesOf(page, () =>
    ribbon(page).evaluate(async (el) => {
      // The days area's width over its columns (ADR 0075: a fraction of a px).
      const canvas = el.querySelector<HTMLElement>(".canvas")!;
      const colW = parseFloat(canvas.querySelector<HTMLElement>(".days")!.style.width) / parseFloat(canvas.style.getPropertyValue("--canvas-days"));
      const dx = 30 * colW + colW / 3;
      const steps = 120;
      let carry = 0;
      for (let i = 0; i < steps; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const want = el.scrollLeft + dx / steps + carry;
        el.scrollLeft = want;
        carry = want - el.scrollLeft;
      }
    }),
  );
  const description =
    `every task covered: zoom ${zoom.deltas.length} frames, first ${ZOOM_START_FRAMES} [${ms(zoom.deltas.slice(0, ZOOM_START_FRAMES))}], later max ${Math.max(...later).toFixed(1)} ms, ` +
    `over 20: ${slow(later)}, p50 ${p50(zoom.deltas).toFixed(1)}; scroll ${scroll.length} frames, max ${Math.max(...scroll).toFixed(1)} ms, over 20: ${slow(scroll)}, p50 ${p50(scroll).toFixed(1)}`;
  test.info().annotations.push({ type: "stress: every card covered", description });
  console.info(`stress: ${description}`);
  expect(zoom.px).toBeCloseTo(zoom.floor, 5); // it ran; nothing else is asserted
  await page.context().close();
});
