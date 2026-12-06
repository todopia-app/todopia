import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { reportFrameEnv } from "./budget-env";
import { routeUnsplashImages } from "./fake-unsplash";
import { BUDGET_COVER, addDays, blur, browserWeekStart, calendar, createAccount, devSeedTasks, devSeedWeek, frame, leftDate, modClick, modKey, openAccountPage, pressKeys, selectedCount } from "./session";

reportFrameEnv(test);

// The selection's budgets (spec M4c §11.2), measured on the real app in the production `dist/` build
// the `auth` project drives (ADR 0009), Chromium only (frame timing in headless WebKit is not
// trustworthy, §9.1). The tasks are bulk-seeded before bootstrap (`devSeedTasks`, `devSeedWeek`) and reach
// the page in its bootstrap. The probes are installed before the app's scripts and measure the main-thread
// work the app controls, the way `palette-budget.spec.ts` and `calendar-budget.spec.ts` do: a
// `MutationObserver` callback right after the DOM change (its layout read forces the layout) plus the
// next frame's rendering step (a message posted from its `requestAnimationFrame` runs after the
// frame's style, layout and paint). The vsync wait between the two is not work and is left out. A
// failing budget is reported, never loosened.
// Task covers (spec §11.2): one task in eight carries a cover (20 photos, `BUDGET_COVER`; `TP_BUDGET_COVERS=0` leaves them
// out), so the sidebar's covered rows and the week's covered cards are on screen in every figure; the photos are served
// from this machine (`routeUnsplashImages`), no test reaches Unsplash.
//   1. `j` / `k` in the sidebar with 10 000 tasks → the new selected row painted ≤ 16 ms p95 (40 + 40);
//   2. `x` on the selected row (10 000 tasks) → the checkbox painted ≤ 16 ms p95 (20, each undone);
//   3. `j` / `k` in the calendar with 500 tasks in the week → the new selected card painted ≤ 16 ms p95;
//   4. `shift+↓` on a selected card (the 500-task week) → the card laid out at its new `--start-min`
//      plus the next frame's rendering step ≤ 16 ms p95 (40 different cards).
// The multi-selection's (spec 2026-11-18-multi-select §10), with the 10 000 tasks in the sidebar and the 500-task week
// on the calendar at once (one session, `devSeedTasks` and `devSeedWeek`); a press is measured from its `pointerdown` (the
// press selects), a date label's from its `click`:
//   5. ⌘-click on a sidebar row → the row tinted ≤ 16 ms p95 (20; the selection bar's count is asserted once after
//      the samples, never timed);
//   6. Shift-click over a range of 50 rows → the 50 rows tinted ≤ 16 ms p95 (20, the viewport tall enough to mount them);
//   7. a date label's click selecting a day of the week (about 70 cards) → the day's cards tinted ≤ 16 ms p95 (20).

// One test at a time, in file order: timings must not share the machine with each other.
test.describe.configure({ mode: "serial" });

const TASKS = 10_000;
const WEEK_TASKS = 500;
const P95_MS = 16;
const STEPS = 40;
const TOGGLES = 20;
const WARMUP = 3;

interface Sample {
  work: number;
  render: number;
}
/** What a sample measures: a step of the selection, a completion, a card's move, a ⌘-click, a range, a day's pick. */
type Mode = "step" | "x" | "shift" | "toggle" | "range" | "day";
interface Probe {
  /** What the next DOM change is measured as. */
  mode: Mode | null;
  /** The start of the sample in progress (the keydown). */
  at: number;
  /** The surface the step is read in (`sidebar` rows or `calendar` items), and the key last seen selected there. */
  surface: "sidebar" | "calendar";
  last: string | null;
  /** The card `shift` waits for: its task id and its `--start-min` before the press. */
  card: { id: string; from: string } | null;
  /** The elements a click's sample waits for: exactly `want` of `selector` are tinted. */
  selector: string;
  want: number;
  step: Sample[];
  x: Sample[];
  shift: Sample[];
  toggle: Sample[];
  range: Sample[];
  day: Sample[];
}
type Win = Window & { __p: Probe };

/** Installed before the app's scripts on every load of the page. */
function installProbe() {
  const p: Probe = { mode: null, at: 0, surface: "sidebar", last: null, card: null, selector: "", want: 0, step: [], x: [], shift: [], toggle: [], range: [], day: [] };
  (window as unknown as Win).__p = p;

  addEventListener(
    "keydown",
    (e) => {
      if (p.mode === "step" && (e.key === "j" || e.key === "k")) p.at = performance.now();
      else if (p.mode === "x" && e.key === "x") p.at = performance.now();
      else if (p.mode === "shift" && e.key === "ArrowDown" && e.shiftKey) p.at = performance.now();
    },
    true,
  );
  // A sidebar press selects on its `pointerdown`; a date label's pick runs in its `click`.
  addEventListener("pointerdown", () => ((p.mode === "toggle" || p.mode === "range") && (p.at = performance.now())), true);
  addEventListener("click", () => (p.mode === "day" && (p.at = performance.now())), true);

  // The frame after a sample's DOM change: its rendering step ends when a message posted from its
  // `requestAnimationFrame` arrives.
  const settle = (done: (render: number) => void) =>
    requestAnimationFrame(() => {
      const frame = performance.now();
      const ch = new MessageChannel();
      ch.port1.onmessage = () => done(performance.now() - frame);
      ch.port2.postMessage(0);
    });

  /** The selected item of the surface: its key (a sidebar slot's `data-key`, a card's task id) and the element to lay out. */
  const selected = () => {
    if (p.surface === "sidebar") {
      const slot = document.querySelector<HTMLElement>("aside [data-task-id].selected");
      return slot ? { key: slot.dataset.key ?? null, el: slot } : undefined;
    }
    const item = document.querySelector<HTMLElement>("[data-surface=calendar] .selected");
    const id = item?.querySelector<HTMLElement>("[data-task-id]")?.dataset.taskId ?? item?.dataset.taskId ?? null;
    return item ? { key: id, el: item } : undefined;
  };

  new MutationObserver(() => {
    const mode = p.mode;
    if (mode === null || p.at === 0) return;
    let el: HTMLElement | undefined;
    if (mode === "step") {
      const s = selected();
      if (!s || s.key === p.last) return;
      p.last = s.key;
      el = s.el;
    } else if (mode === "toggle" || mode === "range" || mode === "day") {
      // The set is on screen when exactly the wanted items carry the tint.
      const tinted = document.querySelectorAll<HTMLElement>(p.selector);
      if (tinted.length !== p.want) return;
      el = tinted[0]!;
    } else if (mode === "x") {
      // The selected row's checkbox now reads "Mark … as not done".
      el = document.querySelector<HTMLElement>('aside [data-task-id].selected input[type="checkbox"][aria-label^="Mark "]') ?? undefined;
      if (!el) return;
    } else {
      const want = p.card;
      if (!want) return;
      const card = document.querySelector(`.ribbon button[data-task-id="${want.id}"]`)?.closest<HTMLElement>(".card");
      if (!card || card.style.getPropertyValue("--start-min") === want.from) return;
      el = card;
    }
    p.mode = null;
    el.getBoundingClientRect(); // style and layout of everything changed so far
    const work = performance.now() - p.at;
    p.at = 0;
    settle((render) => p[mode].push({ work, render }));
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
}

const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!;
const p50 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const fmt = (xs: number[]) => `n=${xs.length}, p50 ${p50(xs).toFixed(1)} ms, p95 ${p95(xs).toFixed(1)} ms, max ${Math.max(...xs).toFixed(1)} ms`;
const totals = (xs: Sample[]) => xs.map((s) => s.work + s.render);

const probe = (page: Page) => page.evaluate(() => (window as unknown as Win).__p);
const count = (page: Page, key: Mode) => page.evaluate((k) => (window as unknown as Win).__p[k].length, key);

/** Arms the probe for one sample of `mode` (and the surface it reads), presses `key`, waits for the sample. */
async function sample(page: Page, mode: "step" | "x" | "shift", key: string, surface: "sidebar" | "calendar" = "sidebar") {
  await sampleOf(page, mode, { surface }, () => page.keyboard.press(key));
}

/** Arms the probe for one sample of `mode` (with what it reads), runs `act`, waits for the sample. */
async function sampleOf(page: Page, mode: Mode, set: Partial<Pick<Probe, "surface" | "selector" | "want">>, act: () => Promise<unknown>) {
  const n = await count(page, mode);
  await page.evaluate(([m, s]) => Object.assign((window as unknown as Win).__p, { mode: m, ...(s as object) }), [mode, set] as const);
  await act();
  await page.waitForFunction(([k, n]) => (window as unknown as Win).__p[k as Mode].length > (n as number), [mode, n] as const);
}

function report(label: string, samples: Sample[], expected: number) {
  const t = totals(samples);
  test.info().annotations.push({
    type: label,
    description: `${fmt(t)}; work p95 ${p95(samples.map((s) => s.work)).toFixed(1)}, rendering step p95 ${p95(samples.map((s) => s.render)).toFixed(1)}`,
  });
  console.info(`${label}: ${fmt(t)} (work p50 ${p50(samples.map((s) => s.work)).toFixed(1)}, rendering step p50 ${p50(samples.map((s) => s.render)).toFixed(1)})`);
  expect(samples).toHaveLength(expected);
  expect(p95(t)).toBeLessThanOrEqual(P95_MS);
}

test.describe("with 10 000 tasks in the sidebar", () => {
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    const account = await createAccount();
    const titles = await devSeedTasks(account, TASKS, { cover: BUDGET_COVER });
    expect(titles).toHaveLength(TASKS);
    page = await openAccountPage(browser, account, {
      context: { viewport: { width: 1440, height: 900 } },
      beforeGoto: async (ctx) => {
        await routeUnsplashImages(ctx);
      },
    });
    context = page.context();
    await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
    await page.addInitScript(installProbe);
    await page.reload();
    await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
    await expect(page.locator("aside [data-task-id]").first()).toBeVisible();
  });

  test.afterAll(async () => {
    await context.close();
  });

  test("j and k in the sidebar paint the new selected row within 16 ms (p95)", async () => {
    test.setTimeout(120_000);
    await blur(page);
    // From the first row: `j` selects it, then 40 steps down (the list scrolls), then 40 back up.
    await pressKeys(page, ["j"]);
    for (let i = 0; i < WARMUP; i++) await sample(page, "step", "j");
    for (let i = 0; i < WARMUP; i++) await sample(page, "step", "k");
    const warm = await count(page, "step");
    for (let i = 0; i < STEPS; i++) await sample(page, "step", "j");
    for (let i = 0; i < STEPS; i++) await sample(page, "step", "k");
    const samples = (await probe(page)).step.slice(warm);
    report("j / k in the sidebar → selected row painted", samples, 2 * STEPS);
  });

  test("x on the selected row paints the completed checkbox within 16 ms (p95)", async () => {
    test.setTimeout(120_000);
    await blur(page);
    const mod = await modKey(page);
    const checkbox = page.locator('aside [data-task-id].selected input[type="checkbox"]');
    for (let i = 0; i < WARMUP + TOGGLES; i++) {
      await pressKeys(page, ["j"]);
      await expect(checkbox).toHaveAttribute("aria-label", /^Complete /);
      const n = await count(page, "x");
      await sample(page, "x", "x");
      // Undone while the row still lingers in its list, so the rows never shift under the next sample.
      await page.keyboard.press(`${mod}+z`);
      await expect(checkbox).toHaveAttribute("aria-label", /^Complete /);
      expect(await count(page, "x")).toBe(n + 1);
    }
    const samples = (await probe(page)).x.slice(WARMUP);
    report("x → checkbox painted", samples, TOGGLES);
  });
});

test.describe("with 500 tasks in the week", () => {
  let context: BrowserContext;
  let page: Page;
  let tasks: Array<{ id: string; minute: number; dur: number }>;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    const account = await createAccount();
    let week = "";
    page = await openAccountPage(browser, account, {
      context: { viewport: { width: 1440, height: 900 } },
      beforeGoto: async (ctx, p) => {
        await routeUnsplashImages(ctx);
        week = await browserWeekStart(p);
        tasks = await devSeedWeek(p, account, week, WEEK_TASKS, BUDGET_COVER);
      },
    });
    context = page.context();
    await blur(page);
    await expect.poll(() => leftDate(page)).toBe(week);
    await expect(calendar(page).locator(".card")).toHaveCount(WEEK_TASKS, { timeout: 30_000 });
    await expect(page.locator('[data-sync="synced"]')).toBeAttached();
    await page.addInitScript(installProbe);
    await page.reload();
    await expect(calendar(page).locator(".card")).toHaveCount(WEEK_TASKS, { timeout: 30_000 });
    await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  });

  test.afterAll(async () => {
    await context.close();
  });

  test("j and k in the calendar paint the new selected card within 16 ms (p95)", async () => {
    test.setTimeout(120_000);
    await blur(page);
    await pressKeys(page, ["g", "c"]);
    await expect(calendar(page).locator(".ribbon")).toBeFocused();
    await pressKeys(page, ["j"]); // the first item of the reading order
    for (let i = 0; i < WARMUP; i++) await sample(page, "step", "j", "calendar");
    for (let i = 0; i < WARMUP; i++) await sample(page, "step", "k", "calendar");
    const warm = await count(page, "step");
    for (let i = 0; i < STEPS; i++) await sample(page, "step", "j", "calendar");
    for (let i = 0; i < STEPS; i++) await sample(page, "step", "k", "calendar");
    const samples = (await probe(page)).step.slice(warm);
    report("j / k in the calendar → selected card painted", samples, 2 * STEPS);
  });

  test("shift+↓ on a selected card lays it out at its new start within 16 ms (p95)", async () => {
    test.setTimeout(240_000);
    const writes = await countWrites(page);
    const cardOf = (id: string) => page.locator(`.ribbon button[data-task-id="${id}"]`);
    const used = new Set<string>();
    const done: Array<{ from: string; to: string }> = [];
    for (let i = 0; i < WARMUP + STEPS; i++) {
      // A different card each time (stepping 37 round the 500) with room for one more quarter hour.
      let t: (typeof tasks)[number] | undefined;
      for (let k = 0; k < tasks.length && !t; k++) {
        const c = tasks[(i * 37 + k) % tasks.length]!;
        if (!used.has(c.id) && c.minute + c.dur + 15 <= 24 * 60) t = c;
      }
      expect(t, "a card to move").toBeDefined();
      used.add(t!.id);
      await settled(page, writes); // the last press's ack has re-laid out its day
      await cardOf(t!.id).focus(); // focus selects it
      await expect(cardOf(t!.id)).toBeFocused();
      const from = await cardOf(t!.id).evaluate((b) => b.closest<HTMLElement>(".card")!.style.getPropertyValue("--start-min"));
      await page.evaluate((card) => ((window as unknown as Win).__p.card = card), { id: t!.id, from });
      await sample(page, "shift", "Shift+ArrowDown", "calendar");
      const to = await cardOf(t!.id).evaluate((b) => b.closest<HTMLElement>(".card")!.style.getPropertyValue("--start-min"));
      done.push({ from, to });
    }
    // Every press moved its card to the next quarter-hour line (the seeded starts are off the grid: 1 to 15 minutes).
    for (const d of done) {
      expect(Number(d.to) % 15).toBe(0);
      expect(Number(d.to) - Number(d.from)).toBeGreaterThan(0);
      expect(Number(d.to) - Number(d.from)).toBeLessThanOrEqual(15);
    }
    const samples = (await probe(page)).shift.slice(WARMUP);
    report("shift+↓ → card laid out", samples, STEPS);
  });
});

test.describe("with 10 000 tasks in the sidebar and 500 in the week", () => {
  const RANGE = 50;
  const SET_SAMPLES = 20;
  const TALL = 3200; // tall enough to mount 50 rows and a few more
  let context: BrowserContext;
  let page: Page;
  let week: string;

  /** The mounted sidebar task slots' keys, top to bottom (the order the range follows). */
  const rowKeys = (p: Page) =>
    p.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("aside [data-task-id]")]
        .map((s) => ({ key: s.dataset.key!, top: parseFloat(s.style.top) }))
        .sort((a, b) => a.top - b.top)
        .map((r) => r.key),
    );
  const slot = (p: Page, key: string) => p.locator(`aside [data-key="${key}"]`);
  const SIDEBAR_SET = "aside [data-task-id].selected";
  const tinted = (p: Page) => p.evaluate((q) => document.querySelectorAll(q).length, SIDEBAR_SET);
  /** A plain press on the row's padding: it selects the row alone and opens nothing. */
  const press = (p: Page, key: string) => slot(p, key).click({ position: { x: 3, y: 8 } });

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    const account = await createAccount();
    const titles = await devSeedTasks(account, TASKS, { cover: BUDGET_COVER });
    expect(titles).toHaveLength(TASKS);
    page = await openAccountPage(browser, account, {
      context: { viewport: { width: 1440, height: 900 } },
      beforeGoto: async (ctx, p) => {
        await routeUnsplashImages(ctx);
        week = await browserWeekStart(p);
        await devSeedWeek(p, account, week, WEEK_TASKS, BUDGET_COVER);
      },
    });
    context = page.context();
    await blur(page);
    await expect.poll(() => leftDate(page)).toBe(week);
    await expect(calendar(page).locator(".card")).toHaveCount(WEEK_TASKS, { timeout: 60_000 });
    await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
    await page.addInitScript(installProbe);
    await page.reload();
    await expect(calendar(page).locator(".card")).toHaveCount(WEEK_TASKS, { timeout: 60_000 });
    await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
    await expect(page.locator("aside [data-task-id]").first()).toBeVisible();
  });

  test.afterAll(async () => {
    await context.close();
  });

  test("⌘-click on a sidebar row tints it within 16 ms (p95)", async () => {
    test.setTimeout(120_000);
    await blur(page);
    const keys = await rowKeys(page);
    await press(page, keys[0]!); // the anchor: one row selected
    for (let i = 1; i <= WARMUP + SET_SAMPLES; i++) {
      const want = (await tinted(page)) + 1;
      await sampleOf(page, "toggle", { selector: SIDEBAR_SET, want }, () => modClick(page, slot(page, keys[i]!).locator("button[data-drag-handle]")));
    }
    expect(await selectedCount(page)).toBe(1 + WARMUP + SET_SAMPLES);
    report("⌘-click on a row → row tinted", (await probe(page)).toggle.slice(WARMUP), SET_SAMPLES);
  });

  test("Shift-click over a range of 50 rows tints them within 16 ms (p95)", async () => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: TALL });
    try {
      await blur(page);
      await expect.poll(async () => (await rowKeys(page)).length).toBeGreaterThanOrEqual(RANGE + 16);
      for (let i = 0; i < WARMUP + SET_SAMPLES; i++) {
        const keys = await rowKeys(page);
        const anchor = i % 15;
        await press(page, keys[anchor]!);
        await expect.poll(() => tinted(page)).toBe(1);
        await sampleOf(page, "range", { selector: SIDEBAR_SET, want: RANGE }, () => slot(page, keys[anchor + RANGE - 1]!).locator("button[data-drag-handle]").click({ modifiers: ["Shift"] }));
        await frame(page);
      }
      report("Shift-click over 50 rows → rows tinted", (await probe(page)).range.slice(WARMUP), SET_SAMPLES);
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });

  test("a date label's click selecting a day paints its cards within 16 ms (p95)", async () => {
    test.setTimeout(120_000);
    await blur(page);
    for (let i = 0; i < WARMUP + SET_SAMPLES; i++) {
      const date = addDays(week, i % 7);
      const day = `[data-surface="calendar"] .day[data-date="${date}"]`;
      const want = await page.evaluate((q) => document.querySelectorAll(q).length, `${day} .card`);
      expect(want, `the cards of ${date}`).toBeGreaterThan(0);
      await sampleOf(page, "day", { selector: `${day} .card.in-set`, want }, () => calendar(page).locator(`.date-cell[data-date="${date}"] .date-label`).click());
      await frame(page);
    }
    report("a date label's click → the day's cards tinted", (await probe(page)).day.slice(WARMUP), SET_SAMPLES);
  });
});

/** Counts the writes to the page's IndexedDB stores (the outbox and the entities): the engine's activity. */
async function countWrites(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __writes: number };
    w.__writes = 0;
    const proto = IDBObjectStore.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const method of ["put", "add", "delete", "clear"]) {
      const native = proto[method]!;
      proto[method] = function (this: IDBObjectStore, ...args: unknown[]) {
        if (this.name === "entities" || this.name === "outbox") w.__writes++;
        return native.apply(this, args);
      };
    }
  });
  return () => page.evaluate(() => (window as unknown as { __writes: number }).__writes);
}

/** Waits until the engine is idle: synced (`data-sync`), and no store write for 300 ms. */
async function settled(page: Page, writes: () => Promise<number>) {
  await expect(page.locator('[data-sync="synced"][data-pending="0"]')).toBeAttached();
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = await writes();
        const same = now === last;
        last = now;
        return same;
      },
      { timeout: 10_000, intervals: [300] },
    )
    .toBe(true);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
}
