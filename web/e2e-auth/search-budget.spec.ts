import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { reportFrameEnv } from "./budget-env";
import { ageDone, blur, createAccount, devSeedTasks, frame, modKey, seededTitle, SEEDED_WORDS, sidebar } from "./session";
import { AUTH_ORIGIN } from "./stack";

reportFrameEnv(test);

// The sidebar search's budgets with 10 000 tasks, 5 000 of them done and archived (spec M4b §11.2),
// measured on the real app in the production `dist/` build the `auth` project drives (ADR 0009),
// Chromium only (frame timing in headless WebKit is not trustworthy; the file name keeps it out of
// `auth-webkit`). The tasks are bulk-seeded in Postgres (`devSeedTasks`: 20 tags, a link per
// task, every other task done), the done ones are aged 200 days (`worker dev-age-done`), and the
// page under test is a fresh browser context of the same user, so the 5 000 old tasks are NOT in its
// bootstrap: the first load is the background pull and every later load the stored archive. The
// probes are installed before the app's scripts and measure the main-thread work the app controls the
// way `palette-budget.spec.ts` does (a callback right after the DOM change, which forces the layout,
// plus the next frame's rendering step; the vsync wait between the two is not work and is left out
// except where stated). A failing budget is reported, never loosened.
//   1. the archive index load: no long task (`PerformanceObserver` `longtask`, observed from before
//      the app starts) over 50 ms from the first document handed to the worker until the last
//      archived one, on the first load (pull) and on the reloads (stored archive); the longest task
//      since the page started (the app's own hydrate, HANDOFF M4a: 56-58 ms) is reported apart;
//   2. a keystroke in the field → its input handled and the next frame's rendering step ≤ 16 ms p95;
//   3. the worker's answer → the results laid out and the next rendering step ≤ 16 ms p95 (the
//      vsync-inclusive figure is reported and held to 2 frames, as the palette's);
//   4. a keystroke (the token filled in) → its results painted ≤ 50 ms p95 (vsync included);
//   5. "Completed" expanded → the archived rows painted ≤ 50 ms p95 (click to the frame's end);
//   6. `⌘F` → the field focused and painted ≤ 16 ms p95.

// One test at a time, in file order, on one page: timings must not share the machine with each other.
test.describe.configure({ mode: "serial" });

const TASKS = 10_000;
const TAGS = 20;
const DONE_SHARE = 0.5;
const ARCHIVED = TASKS * DONE_SHARE;
const DAYS = 200;
const LONG_TASK_MS = 50;
const KEY_P95_MS = 16;
const REPLY_P95_MS = 16;
const REPLY_FRAMES = 2;
const QUERY_P95_MS = 50;
const EXPAND_P95_MS = 50;
const FOCUS_P95_MS = 16;
const FRAME_MS = 1000 / 60;
const KEYS = 40;
const QUERIES = 30;
const QUERY_WARMUP = 3;
const EXPANDS = 20;
const EXPAND_WARMUP = 3;
const FOCUSES = 30;
const FOCUS_WARMUP = 3;
const LOADS = 3;

interface Sample {
  work: number;
  render: number;
}
interface QuerySample {
  /** The worker's reply to the laid-out rows, and the next frame's rendering step. */
  work: number;
  render: number;
  /** Reply → painted, the vsync wait included. */
  raw: number;
  /** The keystroke (the input event) → painted. */
  total: number;
}
interface Probe {
  mode: "key" | "task" | "expand" | "focus" | null;
  /** The start of the sample in progress. */
  at: number;
  /** The worker's last reply, and the time the query under test was armed. */
  replyAt: number;
  armedAt: number;
  queries: number;
  replies: number;
  /** Documents posted to the worker, the archived ones by id, and the spans of those posts. */
  docs: number;
  archived: Set<string>;
  firstPost: number | undefined;
  lastArchivedPost: number | undefined;
  longTasks: Array<{ start: number; end: number }>;
  key: Sample[];
  task: QuerySample[];
  expand: number[];
  focus: Sample[];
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
    archived: new Set(),
    firstPost: undefined,
    lastArchivedPost: undefined,
    longTasks: [],
    key: [],
    task: [],
    expand: [],
    focus: [],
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
        const docs = (m as { docs: Array<{ id: string; archived?: boolean }> }).docs;
        p.firstPost ??= t;
        p.docs += docs.length;
        let archived = false;
        for (const d of docs) {
          if (!d.archived) continue;
          archived = true;
          p.archived.add(d.id);
        }
        if (archived) p.lastArchivedPost = performance.now();
      } else if (type === "query") p.queries++;
      (Native.prototype.postMessage as (...a: unknown[]) => void).call(this, m, ...rest);
    }
  };

  // The frame after a sample's DOM change: its rendering step ends when a message posted from its
  // `requestAnimationFrame` arrives.
  const settle = (done: (render: number) => void) =>
    requestAnimationFrame(() => {
      const frame = performance.now();
      const ch = new MessageChannel();
      ch.port1.onmessage = () => done(performance.now() - frame);
      ch.port2.postMessage(0);
    });
  const search = (t: EventTarget | null) => t instanceof HTMLInputElement && t.type === "search";

  addEventListener(
    "keydown",
    (e) => {
      if (p.mode === "key" && (e.key.length === 1 || e.key === "Backspace") && !e.metaKey && !e.ctrlKey && search(e.target)) p.at = performance.now();
      else if (p.mode === "focus" && e.key === "f" && (e.metaKey || e.ctrlKey)) p.at = performance.now();
    },
    true,
  );
  // `task` mode fills a whole token: its start is the input event itself.
  addEventListener(
    "input",
    (e) => {
      if (p.mode === "task" && search(e.target)) p.at = performance.now();
    },
    true,
  );
  // A keystroke (mode `key`): the input event has run the app's own handlers and Svelte has flushed
  // its updates (a microtask checkpoint follows every listener), so this window listener, which runs
  // after the field's, sees the DOM the keystroke produced. No macrotask hop: the main thread runs
  // the next frame before a posted message when input is pending.
  addEventListener("input", (e) => {
    if (p.mode !== "key" || p.at === 0 || !search(e.target)) return;
    document.documentElement.getBoundingClientRect(); // style and layout of everything changed so far
    const work = performance.now() - p.at;
    p.at = 0;
    p.mode = null;
    settle((render) => p.key.push({ work, render }));
  });
  addEventListener(
    "click",
    (e) => {
      if (p.mode === "expand" && e.target instanceof Element && e.target.closest("[data-key=toggle] button")) p.at = performance.now();
    },
    true,
  );
  // The results after a worker reply (`task`, `expand`).
  new MutationObserver(() => {
    const mode = p.mode;
    if (mode === "focus") {
      // `⌘F`: the field takes focus inside the keydown's handler and Svelte's flush follows it (the
      // hint leaves the field); this callback is the microtask after both.
      if (p.at === 0 || !search(document.activeElement)) return;
      document.documentElement.getBoundingClientRect();
      const work = performance.now() - p.at;
      p.at = 0;
      p.mode = null;
      settle((render) => p.focus.push({ work, render }));
      return;
    }
    if (mode !== "task" && mode !== "expand") return;
    if (p.at === 0 || p.replyAt <= p.armedAt) return;
    const list = document.querySelector('aside [role="list"][aria-label="Search results"]');
    if (!list) return;
    if (!list.querySelector(mode === "task" ? '[data-key^="o:"]' : '[data-key^="c:"]')) return;
    p.mode = null;
    list.getBoundingClientRect(); // style and layout of everything changed so far
    const reply = p.replyAt;
    const at = p.at;
    const work = performance.now() - reply;
    p.at = 0;
    settle((render) => {
      const done = performance.now();
      if (mode === "task") p.task.push({ work, render, raw: done - reply, total: done - at });
      else p.expand.push(done - at);
    });
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
}

const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!;
const p50 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const fmt = (xs: number[]) => `n=${xs.length}, p50 ${p50(xs).toFixed(1)} ms, p95 ${p95(xs).toFixed(1)} ms, max ${Math.max(...xs).toFixed(1)} ms`;
const totals = (xs: Sample[]) => xs.map((s) => s.work + s.render);

/** The probe as the test reads it (the archived ids as a count). */
type ProbeOut = Omit<Probe, "archived"> & { archived: number };
const probe = (page: Page): Promise<ProbeOut> =>
  page.evaluate(() => {
    const p = (window as unknown as Win).__p;
    return { ...p, archived: p.archived.size };
  });
const count = (page: Page, key: "key" | "task" | "expand" | "focus") => page.evaluate((k) => (window as unknown as Win).__p[k].length, key);
const field = (page: Page) => sidebar(page).getByRole("searchbox", { name: "Search tasks" });
const results = (page: Page) => sidebar(page).getByRole("list", { name: "Search results" });
const idle = (page: Page) =>
  page.waitForFunction(() => {
    const p = (window as unknown as Win).__p;
    return p.replies >= p.queries;
  });
const report = (type: string, description: string) => {
  test.info().annotations.push({ type, description });
  console.info(`${type}: ${description}`);
};

let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  const account = await createAccount();
  const titles = await devSeedTasks(account, TASKS, { tags: TAGS, done: DONE_SHARE });
  expect(titles).toHaveLength(TASKS);
  expect(titles[TASKS - 1]).toBe(seededTitle(TASKS - 1));
  expect(ageDone(account.workspaceId, DAYS)).toBe(ARCHIVED);
  // The device under test: a fresh context of the seeded user (no IndexedDB), probes in before the app.
  context = await browser.newContext({ baseURL: AUTH_ORIGIN, viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: "tp_session", value: account.session, url: AUTH_ORIGIN, httpOnly: true, sameSite: "Lax" }]);
  await context.addInitScript(installProbe);
  page = await context.newPage();
});

test.afterAll(async () => {
  await context.close();
});

test("the archive index load of 5 000 tasks has no long task over 50 ms: the first load (pull) and the reloads (stored archive)", async () => {
  test.setTimeout(300_000);
  const loads: Array<{ kind: string; inLoad: number; overall: number; loadMs: number }> = [];
  for (let i = 0; i < 1 + 1 + LOADS; i++) {
    // 0 is the first sign-in (the pull), 1 a warm-up reload, the rest measured reloads (the stored archive).
    if (i === 0) await page.goto("/app/");
    else await page.reload();
    await expect(page.locator("[data-testid=shell]")).toBeVisible();
    await page.waitForFunction((n) => (window as unknown as Win).__p.archived.size >= n, ARCHIVED, { timeout: 120_000 });
    await expect(page.locator('[data-sync="synced"]')).toBeAttached();
    const p = await probe(page);
    expect(p.archived).toBe(ARCHIVED);
    // From the first document to the last archived one; the app's own start (hydrating and
    // rendering the open tasks, 56-58 ms in HANDOFF M4a) comes before it and is reported apart.
    const from = p.firstPost!;
    const to = p.lastArchivedPost!;
    const during = p.longTasks.filter((t) => t.end > from && t.start < to).map((t) => t.end - t.start);
    const overall = p.longTasks.map((t) => t.end - t.start);
    if (i === 0 || i === 2) {
      const all = p.longTasks.map((t) => `${(t.start - from).toFixed(0)}+${(t.end - t.start).toFixed(0)}`).join(" ");
      console.info(`load ${i}: long tasks (start relative to the first post + duration, ms) [${all}]; posts ${from.toFixed(0)}..${to.toFixed(0)} ms`);
    }
    if (i === 0 || i > 1) loads.push({ kind: i === 0 ? "pull" : "stored", inLoad: Math.max(0, ...during), overall: Math.max(0, ...overall), loadMs: to - from });
  }
  const line = (k: string) => {
    const ls = loads.filter((l) => l.kind === k);
    return (
      `${k} (${ls.length}): longest task while the documents are posted [${ls.map((l) => l.inLoad.toFixed(1)).join(" ")}] ms; ` +
      `longest since the page started [${ls.map((l) => l.overall.toFixed(1)).join(" ")}] ms; first to last archived post [${ls.map((l) => l.loadMs.toFixed(0)).join(" ")}] ms`
    );
  };
  report("archive index load", `${line("pull")}; ${line("stored")}`);
  expect(Math.max(...loads.map((l) => l.inLoad))).toBeLessThanOrEqual(LONG_TASK_MS);
});

test("a keystroke in the search field is handled and painted within 16 ms (p95)", async () => {
  test.setTimeout(120_000);
  await blur(page);
  await page.keyboard.press(`${await modKey(page)}+f`);
  await expect(field(page)).toBeFocused();
  // 40 keystrokes that each change the query: a word typed, deleted to the empty field, another typed,
  // deleted, a third typed. After each, the worker's answer is waited for and two frames let the rows land,
  // so a late answer never falls into the next sample.
  const word = (w: string) => w.split("");
  const keys = [...word("budget"), ...Array(6).fill("Backspace"), ...word("garden"), ...Array(6).fill("Backspace"), ...word("travel"), ...Array(6).fill("Backspace"), ...word("re"), ...Array(2).fill("Backspace")];
  expect(keys).toHaveLength(40);
  const warm = ["w", "e", "Backspace", "Backspace"];
  for (const k of [...warm, ...keys]) {
    await idle(page);
    await frame(page);
    const n = await count(page, "key");
    await page.evaluate(() => ((window as unknown as Win).__p.mode = "key"));
    await page.keyboard.press(k);
    await page.waitForFunction((n) => (window as unknown as Win).__p.key.length > n, n);
  }
  await idle(page);
  const measured = (await probe(page)).key.slice(warm.length);
  const t = totals(measured);
  report(
    "keystroke → painted",
    `${fmt(t)}; work p95 ${p95(measured.map((s) => s.work)).toFixed(1)}, rendering step p95 ${p95(measured.map((s) => s.render)).toFixed(1)}`,
  );
  expect(measured).toHaveLength(KEYS);
  expect(p95(t)).toBeLessThanOrEqual(KEY_P95_MS);
  await field(page).fill("");
  await expect(results(page)).toHaveCount(0);
});

test("a query's results are painted within 16 ms of the worker's answer and 50 ms of the keystroke (p95)", async () => {
  test.setTimeout(180_000);
  await blur(page);
  await page.keyboard.press(`${await modKey(page)}+f`);
  await expect(field(page)).toBeFocused();
  for (let i = 0; i < QUERY_WARMUP + QUERIES; i++) {
    await idle(page);
    await frame(page);
    const n = await count(page, "task");
    // A different token each time, so the rows always change: "n04721" matches one seeded title and
    // fuzzy-matches its neighbours, open and archived.
    const token = `n${String((i * 977 + 41) % TASKS).padStart(5, "0")}`;
    await page.evaluate(() => {
      const p = (window as unknown as Win).__p;
      p.at = 0;
      p.armedAt = performance.now();
      p.mode = "task";
    });
    await field(page).fill(token);
    await page.waitForFunction((n) => (window as unknown as Win).__p.task.length > n, n);
  }
  await idle(page);
  const samples = (await probe(page)).task.slice(QUERY_WARMUP);
  const answer = samples.map((s) => s.work + s.render);
  const raw = samples.map((s) => s.raw);
  const total = samples.map((s) => s.total);
  report("answer → painted", `${fmt(answer)}; with the vsync wait ${fmt(raw)} = p95 ${(p95(raw) / FRAME_MS).toFixed(2)} frames of ${FRAME_MS.toFixed(1)} ms`);
  report("keystroke → results painted", fmt(total));
  expect(samples).toHaveLength(QUERIES);
  expect(p95(answer)).toBeLessThanOrEqual(REPLY_P95_MS);
  expect(p95(raw)).toBeLessThanOrEqual(REPLY_FRAMES * FRAME_MS);
  expect(p95(total)).toBeLessThanOrEqual(QUERY_P95_MS);
  await field(page).fill("");
  await expect(results(page)).toHaveCount(0);
});

test('expanding "Completed" paints the archived rows within 50 ms (p95)', async () => {
  test.setTimeout(180_000);
  await blur(page);
  const scroller = sidebar(page).locator(".results .scroller");
  const toggle = sidebar(page).getByRole("button", { name: /^Completed \(/ });
  for (let i = 0; i < EXPAND_WARMUP + EXPANDS; i++) {
    // A word of the seed: ~400 archived tasks match it, of which the first 100 are shown. Each word is
    // a different set, so every expand admits its rows from the store's archive (A31).
    const word = SEEDED_WORDS[i % SEEDED_WORDS.length]!;
    await field(page).fill(word);
    await expect(results(page)).toBeVisible();
    await idle(page);
    // The toggle follows the open rows: scroll the results so that it is the top row.
    await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(toggle).toBeVisible();
    const top = await sidebar(page).locator("[data-key=toggle]").evaluate((el) => parseFloat((el as HTMLElement).style.top));
    await scroller.evaluate((el, top) => (el.scrollTop = top), top);
    await frame(page);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    const n = await count(page, "expand");
    await page.evaluate(() => {
      const p = (window as unknown as Win).__p;
      p.at = 0;
      p.armedAt = performance.now();
      p.mode = "expand";
    });
    await toggle.click();
    await page.waitForFunction((n) => (window as unknown as Win).__p.expand.length > n, n);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await idle(page);
    await toggle.click(); // collapse again for the next word
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await idle(page);
  }
  const samples = (await probe(page)).expand.slice(EXPAND_WARMUP);
  report("Completed expand → archived rows painted", fmt(samples));
  expect(samples).toHaveLength(EXPANDS);
  expect(p95(samples)).toBeLessThanOrEqual(EXPAND_P95_MS);
  await field(page).fill("");
});

test("⌘F focuses the field and paints within 16 ms (p95)", async () => {
  test.setTimeout(120_000);
  const mod = await modKey(page);
  for (let i = 0; i < FOCUS_WARMUP + FOCUSES; i++) {
    await blur(page);
    await expect(field(page)).not.toBeFocused();
    await frame(page);
    const n = await count(page, "focus");
    await page.evaluate(() => {
      const p = (window as unknown as Win).__p;
      p.at = 0;
      p.mode = "focus";
    });
    await page.keyboard.press(`${mod}+f`);
    await page.waitForFunction((n) => (window as unknown as Win).__p.focus.length > n, n);
    await expect(field(page)).toBeFocused();
  }
  const samples = (await probe(page)).focus.slice(FOCUS_WARMUP);
  const t = totals(samples);
  report("⌘F → painted", `${fmt(t)}; work p95 ${p95(samples.map((s) => s.work)).toFixed(1)}, rendering step p95 ${p95(samples.map((s) => s.render)).toFixed(1)}`);
  expect(samples).toHaveLength(FOCUSES);
  expect(p95(t)).toBeLessThanOrEqual(FOCUS_P95_MS);
});
