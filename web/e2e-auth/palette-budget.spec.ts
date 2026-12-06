import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { reportFrameEnv } from "./budget-env";
import { blur, createAccount, devSeedTasks, modKey, openAccountPage, seededTitle } from "./session";

reportFrameEnv(test);

// The command palette's budgets with 10 000 tasks (spec M4a §11.2), measured on the real app in the
// production `dist/` build the `auth` project drives (ADR 0009), Chromium only (frame timing in
// headless WebKit is not trustworthy, §9.1). The tasks are bulk-seeded before bootstrap
// (`devSeedTasks`) and reach the page by a reload (the store hydrates from IndexedDB). The probes are
// installed before the app's scripts and measure the main-thread work the app controls, the way
// `calendar-budget.spec.ts` does (a `MutationObserver` callback right after the DOM change, which
// forces the layout), plus the next frame's rendering step (a message posted from its
// `requestAnimationFrame` runs after the frame's style, layout and paint). The vsync wait between the
// two is not work and is left out, except in budget 4, which is stated in frames. A failing budget is
// reported, never loosened.
//   1. `⌘K` → the palette's rows laid out and painted ≤ 16 ms p95 (20 opens);
//   2. a keystroke in the field → the command rows laid out and painted ≤ 16 ms p95 (40 keystrokes,
//      typed and deleted, the empty query included);
//   3. the first index load after a reload: no long task (`PerformanceObserver` `longtask`, observed
//      from before the app starts) over 50 ms while the client hands the 10 000 documents to the worker;
//   4. a task query: from the worker's reply to the rows painted ≤ 2 frames (p95 over 20 queries,
//      the vsync wait included).

// One test at a time, in file order, on one page: timings must not share the machine with each other.
test.describe.configure({ mode: "serial" });

const TASKS = 10_000;
const OPEN_P95_MS = 16;
const KEY_P95_MS = 16;
const LONG_TASK_MS = 50;
const FRAME_MS = 1000 / 60;
const REPLY_FRAMES = 2;
const OPENS = 20;
const OPEN_WARMUP = 3;
const KEYS = 40;
const QUERIES = 20;
const QUERY_WARMUP = 3;
const LOADS = 4;

interface Sample {
  work: number;
  render: number;
}
interface Probe {
  mode: "open" | "key" | "task" | null;
  /** The start of the sample in progress. */
  at: number;
  /** The worker's last reply, and the time the query under test was armed (`mode: "task"`). */
  replyAt: number;
  armedAt: number;
  queries: number;
  replies: number;
  /** Documents posted to the worker, and the span of those posts (`performance.now()`). */
  docs: number;
  firstPost: number | undefined;
  lastPost: number | undefined;
  longTasks: Array<{ start: number; end: number }>;
  open: Sample[];
  key: Sample[];
  /** Worker's reply → painted, ms. */
  task: number[];
}
type Win = Window & { __p: Probe };

/** Installed before the app's scripts on every load of the page. */
function installProbe() {
  const p: Probe = {
    mode: null,
    at: 0,
    replyAt: 0,
    armedAt: 0,
    queries: 0,
    replies: 0,
    docs: 0,
    firstPost: undefined,
    lastPost: undefined,
    longTasks: [],
    open: [],
    key: [],
    task: [],
  };
  (window as unknown as Win).__p = p;

  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) p.longTasks.push({ start: e.startTime, end: e.startTime + e.duration });
  }).observe({ type: "longtask", buffered: true });

  // The search worker: its replies (a listener added at construction runs before the client's
  // `onmessage`) and what the client posts to it.
  const Native = Worker;
  window.Worker = class extends Native {
    constructor(...args: ConstructorParameters<typeof Worker>) {
      super(...args);
      this.addEventListener("message", (e: MessageEvent) => {
        if ((e.data as { type?: string } | null)?.type !== "result") return;
        p.replyAt = performance.now();
        p.replies++;
      });
    }
    postMessage(m: unknown, ...rest: unknown[]) {
      const t = performance.now();
      const type = (m as { type?: string } | null)?.type;
      if (type === "upsert") {
        p.firstPost ??= t;
        p.docs += (m as { docs: unknown[] }).docs.length;
        p.lastPost = performance.now();
      } else if (type === "query") p.queries++;
      (Native.prototype.postMessage as (...a: unknown[]) => void).call(this, m, ...rest);
    }
  };

  addEventListener(
    "keydown",
    (e) => {
      if (p.mode === "open" && e.key === "k" && (e.metaKey || e.ctrlKey)) p.at = performance.now();
      else if (p.mode === "key" && (e.key.length === 1 || e.key === "Backspace") && !e.metaKey && !e.ctrlKey) p.at = performance.now();
    },
    true,
  );

  // The frame after a sample's DOM change: its rendering step ends when a message posted from its
  // `requestAnimationFrame` arrives.
  const settle = (done: (render: number) => void) =>
    requestAnimationFrame(() => {
      const frame = performance.now();
      const ch = new MessageChannel();
      ch.port1.onmessage = () => done(performance.now() - frame);
      ch.port2.postMessage(0);
    });
  new MutationObserver(() => {
    const mode = p.mode;
    if (mode === null) return;
    const list = document.querySelector('[data-overlay="palette"] [role="listbox"]');
    if (!list) return;
    if (mode === "open") {
      if (!list.querySelector('[role="option"]')) return;
    } else if (mode === "key") {
      if (p.at === 0) return;
    } else if (p.replyAt <= p.armedAt || !list.querySelector('[role="option"]')) return;

    p.mode = null;
    list.getBoundingClientRect(); // style and layout of everything changed so far
    if (mode === "task") {
      // The reply's rows, from the reply to the end of the next frame's rendering step.
      const reply = p.replyAt;
      settle(() => p.task.push(performance.now() - reply));
      return;
    }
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
const count = (page: Page, key: "open" | "key" | "task") => page.evaluate((k) => (window as unknown as Win).__p[k].length, key);
const field = (page: Page) => page.getByRole("combobox", { name: "Search or run a command" });
const palette = (page: Page) => page.locator('[data-overlay="palette"]');

let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const account = await createAccount();
  const titles = await devSeedTasks(account, TASKS);
  expect(titles).toHaveLength(TASKS);
  expect(titles[TASKS - 1]).toBe(seededTitle(TASKS - 1));
  page = await openAccountPage(browser, account, { context: { viewport: { width: 1440, height: 900 } } });
  context = page.context();
  await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
  await page.addInitScript(installProbe);
});

test.afterAll(async () => {
  await context.close();
});

test("the first index load of 10 000 tasks after a reload has no long task over 50 ms", async () => {
  test.setTimeout(300_000);
  const WARMUP = 1;
  const loads: Array<{ inLoad: number; overall: number; loadMs: number }> = [];
  for (let i = 0; i < WARMUP + LOADS; i++) {
    await page.reload();
    await page.waitForFunction((n) => (window as unknown as Win).__p.docs >= n, TASKS, { timeout: 120_000 });
    await expect(page.locator('[data-sync="synced"]')).toBeAttached();
    const p = await probe(page);
    expect(p.docs).toBe(TASKS); // each id goes out once
    // The load is the span of the posts: the first reload's change batch marks every task and the
    // client posts 500 documents a frame. The one long task before it (56-60 ms) is the app's own
    // start, hydrating and rendering 10 000 tasks: it is the same 55-60 ms with the search stubbed
    // out (checked by hand once), so it is reported apart, as "since the page started".
    const from = p.firstPost!;
    const to = p.lastPost!;
    const during = p.longTasks.filter((t) => t.end > from && t.start < to).map((t) => t.end - t.start);
    const overall = p.longTasks.map((t) => t.end - t.start);
    if (i >= WARMUP) loads.push({ inLoad: Math.max(0, ...during), overall: Math.max(0, ...overall), loadMs: to - from });
  }
  const description =
    `${LOADS} loads: longest task while the 10 000 documents are posted [${loads.map((l) => l.inLoad.toFixed(1)).join(" ")}] ms; ` +
    `longest since the page started (the app's start, before the load) [${loads.map((l) => l.overall.toFixed(1)).join(" ")}] ms; first to last post [${loads.map((l) => l.loadMs.toFixed(0)).join(" ")}] ms`;
  test.info().annotations.push({ type: "first index load", description });
  console.info(`first index load: ${description}`);
  expect(Math.max(...loads.map((l) => l.inLoad))).toBeLessThanOrEqual(LONG_TASK_MS);
});

test("⌘K paints the palette within 16 ms (p95)", async () => {
  test.setTimeout(120_000);
  await blur(page);
  const mod = await modKey(page);
  for (let i = 0; i < OPEN_WARMUP + OPENS; i++) {
    await page.evaluate(() => ((window as unknown as Win).__p.mode = "open"));
    await page.keyboard.press(`${mod}+k`);
    await page.waitForFunction((n) => (window as unknown as Win).__p.open.length >= n, i + 1);
    await expect(field(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
  }
  const samples = (await probe(page)).open.slice(OPEN_WARMUP);
  const t = totals(samples);
  test.info().annotations.push({
    type: "⌘K → painted",
    description: `${fmt(t)}; work p95 ${p95(samples.map((s) => s.work)).toFixed(1)}, rendering step p95 ${p95(samples.map((s) => s.render)).toFixed(1)}`,
  });
  console.info(`⌘K → painted: ${fmt(t)} (work p50 ${p50(samples.map((s) => s.work)).toFixed(1)}, rendering step p50 ${p50(samples.map((s) => s.render)).toFixed(1)})`);
  expect(samples).toHaveLength(OPENS);
  expect(p95(t)).toBeLessThanOrEqual(OPEN_P95_MS);
});

test("a keystroke paints the command rows within 16 ms (p95)", async () => {
  test.setTimeout(120_000);
  await blur(page);
  await page.keyboard.press(`${await modKey(page)}+k`);
  await expect(field(page)).toBeFocused();
  // 40 keystrokes that each change the rows: a word typed, deleted to the empty query, another
  // typed, deleted, a third typed. After each, the worker's answer to the query is waited for, so a
  // late task row never lands inside the next sample.
  const word = (w: string) => w.split("");
  const keys = [...word("calendar"), ...Array(8).fill("Backspace"), ...word("priority"), ...Array(8).fill("Backspace"), ...word("settings")];
  expect(keys).toHaveLength(KEYS);
  const warm = ["w", "e", "Backspace", "Backspace"];
  for (const k of [...warm, ...keys]) {
    await page.waitForFunction(() => {
      const p = (window as unknown as Win).__p;
      return p.replies >= p.queries;
    });
    const n = await count(page, "key");
    await page.evaluate(() => ((window as unknown as Win).__p.mode = "key"));
    await page.keyboard.press(k);
    await page.waitForFunction((n) => (window as unknown as Win).__p.key.length > n, n);
  }
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  const measured = (await probe(page)).key.slice(warm.length);
  const t = totals(measured);
  test.info().annotations.push({
    type: "keystroke → command rows painted",
    description: `${fmt(t)}; work p95 ${p95(measured.map((s) => s.work)).toFixed(1)}, rendering step p95 ${p95(measured.map((s) => s.render)).toFixed(1)}`,
  });
  console.info(`keystroke → painted: ${fmt(t)} (work p50 ${p50(measured.map((s) => s.work)).toFixed(1)}, rendering step p50 ${p50(measured.map((s) => s.render)).toFixed(1)})`);
  expect(measured).toHaveLength(KEYS);
  expect(p95(t)).toBeLessThanOrEqual(KEY_P95_MS);
});

test("a task query is painted within two frames of the worker's reply (p95)", async () => {
  test.setTimeout(120_000);
  await blur(page);
  await page.keyboard.press(`${await modKey(page)}+k`);
  await expect(field(page)).toBeFocused();
  for (let i = 0; i < QUERY_WARMUP + QUERIES; i++) {
    await page.waitForFunction(() => {
      const p = (window as unknown as Win).__p;
      return p.replies >= p.queries;
    });
    const n = await count(page, "task");
    // A different token each time, so the rows always change: "n04721" prefix-matches a handful of
    // the seeded titles ("… n04721") and fuzzy-matches their neighbours.
    const token = `n${String((i * 977 + 41) % TASKS).padStart(5, "0")}`;
    await page.evaluate(() => {
      const p = (window as unknown as Win).__p;
      p.armedAt = performance.now();
      p.mode = "task";
    });
    await field(page).fill(token);
    await page.waitForFunction((n) => (window as unknown as Win).__p.task.length > n, n);
    await expect(palette(page).getByRole("group", { name: "Tasks" }).getByRole("option").first()).toBeVisible();
  }
  await page.keyboard.press("Escape");
  const samples = (await probe(page)).task.slice(QUERY_WARMUP);
  const frames = samples.map((ms) => ms / FRAME_MS);
  test.info().annotations.push({
    type: "task query: reply → painted",
    description: `${fmt(samples)} = p50 ${p50(frames).toFixed(2)}, p95 ${p95(frames).toFixed(2)}, max ${Math.max(...frames).toFixed(2)} frames of ${FRAME_MS.toFixed(1)} ms`,
  });
  console.info(`task query reply → painted: ${fmt(samples)} = p95 ${p95(frames).toFixed(2)} frames (max ${Math.max(...frames).toFixed(2)})`);
  expect(samples).toHaveLength(QUERIES);
  expect(p95(samples)).toBeLessThanOrEqual(REPLY_FRAMES * FRAME_MS);
});
