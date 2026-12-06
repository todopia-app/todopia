import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { reportFrameEnv } from "./budget-env";
import { blur, createAccount, devSeedTasks, modKey, openAccountPage, pressKeys } from "./session";

reportFrameEnv(test);

// The backlog's client budgets (spec M5a §11.2), measured on the real app in the production `dist/` build
// the `auth` project drives (ADR 0009), Chromium only (frame timing in headless WebKit is not trustworthy,
// §9.1). The 10 000 tasks (2 000 of them in the backlog) are bulk-seeded before bootstrap (`devSeedTasks`)
// and reach the page in its bootstrap. The probes are installed before the app's scripts and measure the
// main-thread work the app controls, the way `selection-budget.spec.ts` does: a `MutationObserver`
// callback right after the DOM change (its layout read forces the layout) plus the next frame's rendering
// step (a message posted from its `requestAnimationFrame` runs after the frame's style, layout and
// paint). The vsync wait between the two is not work and is left out. A failing budget is reported,
// never loosened.
//   1. `b` on the selected row (10 000 tasks) → the row gone from the lists, painted ≤ 16 ms p95 (20, each undone);
//   2. `g b` (10 000 tasks, 2 000 in the backlog) → the backlog's rows painted ≤ 50 ms p95 (20 opens, each closed).

// One test at a time, in file order: timings must not share the machine with each other.
test.describe.configure({ mode: "serial" });

const TASKS = 10_000;
const BACKLOG_SHARE = 0.2;
const B_BUDGET_MS = 16;
const OPEN_BUDGET_MS = 50;
const SAMPLES = 20;
const WARMUP = 3;

interface Sample {
  work: number;
  render: number;
}
interface Probe {
  /** What the next DOM change is measured as: a `b` on a row leaving the lists, or the backlog opening. */
  mode: "b" | "open" | null;
  /** The start of the sample in progress (the keydown of the `b`). */
  at: number;
  /** The task id `b` waits to see leave the lists. */
  target: string | null;
  b: Sample[];
  open: Sample[];
}
type Win = Window & { __p: Probe };

/** Installed before the app's scripts on every load of the page. */
function installProbe() {
  const p: Probe = { mode: null, at: 0, target: null, b: [], open: [] };
  (window as unknown as Win).__p = p;

  // `b` is the last key of both measures (`g b` opens the backlog); the `g` before it starts nothing.
  addEventListener(
    "keydown",
    (e) => {
      if (p.mode !== null && e.key === "b" && !e.metaKey && !e.ctrlKey) p.at = performance.now();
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
    if (mode === null || p.at === 0) return;
    let el: HTMLElement | null;
    if (mode === "b") {
      // The row of the task left the sidebar's rows (it is a backlog task now).
      if (!p.target || document.querySelector(`aside [data-task-id="${p.target}"]`)) return;
      el = document.querySelector<HTMLElement>("aside .list");
    } else {
      // The backlog's rows are in the DOM: its aside is up and holds a task row.
      el = document.querySelector<HTMLElement>('aside[aria-label="Backlog"] .list');
      if (!el || !el.querySelector("[data-task-id]")) return;
    }
    p.mode = null;
    el?.getBoundingClientRect(); // style and layout of everything changed so far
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
const count = (page: Page, key: "b" | "open") => page.evaluate((k) => (window as unknown as Win).__p[k].length, key);

/** Arms the probe for one sample of `mode`, presses `keys` and waits for the sample. */
async function sample(page: Page, mode: "b" | "open", keys: string[], target?: string) {
  const n = await count(page, mode);
  await page.evaluate(
    ([m, t]) => {
      const p = (window as unknown as Win).__p;
      p.mode = m as Probe["mode"];
      p.target = t || null;
    },
    [mode, target ?? ""],
  );
  for (const key of keys) await page.keyboard.press(key);
  await page.waitForFunction(([k, n]) => (window as unknown as Win).__p[k as "b" | "open"].length > (n as number), [mode, n] as const);
}

function report(label: string, samples: Sample[], expected: number, budget: number) {
  const t = totals(samples);
  test.info().annotations.push({
    type: label,
    description: `${fmt(t)}; work p95 ${p95(samples.map((s) => s.work)).toFixed(1)}, rendering step p95 ${p95(samples.map((s) => s.render)).toFixed(1)}`,
  });
  console.info(`${label}: ${fmt(t)} (work p50 ${p50(samples.map((s) => s.work)).toFixed(1)}, rendering step p50 ${p50(samples.map((s) => s.render)).toFixed(1)})`);
  expect(samples).toHaveLength(expected);
  expect(p95(t)).toBeLessThanOrEqual(budget);
}

test.describe("with 10 000 tasks, 2 000 of them in the backlog", () => {
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    const account = await createAccount();
    const titles = await devSeedTasks(account, TASKS, { backlog: BACKLOG_SHARE });
    expect(titles).toHaveLength(TASKS);
    page = await openAccountPage(browser, account, { context: { viewport: { width: 1440, height: 900 } } });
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

  test("b on the selected row takes it out of the lists within 16 ms (p95)", async () => {
    test.setTimeout(120_000);
    await blur(page);
    const mod = await modKey(page);
    const selected = page.locator("aside [data-task-id].selected");
    const seen = new Set<string>();
    for (let i = 0; i < WARMUP + SAMPLES; i++) {
      await pressKeys(page, ["j"]);
      await expect(selected).toHaveCount(1);
      const id = (await selected.getAttribute("data-task-id"))!;
      seen.add(id);
      const n = await count(page, "b");
      await sample(page, "b", ["b"], id);
      // Undone at once: the row comes back where it was, so the rows never shift under the next sample.
      await page.keyboard.press(`${mod}+z`);
      await expect(page.locator(`aside [data-task-id="${id}"]`)).toHaveCount(1);
      expect(await count(page, "b")).toBe(n + 1);
    }
    expect(seen.size, "a different row each time").toBeGreaterThan(1);
    const samples = (await probe(page)).b.slice(WARMUP);
    report("b → row gone from the lists", samples, SAMPLES, B_BUDGET_MS);
  });

  test("g b paints the backlog's rows within 50 ms (p95)", async () => {
    test.setTimeout(180_000);
    await blur(page);
    for (let i = 0; i < WARMUP + SAMPLES; i++) {
      await sample(page, "open", ["g", "b"]);
      await expect(page.locator('aside[aria-label="Backlog"] [data-task-id]').first()).toBeVisible();
      // Closed again (not measured): the lists' rows are back before the next open.
      await pressKeys(page, ["g", "b"]);
      await expect(page.locator('aside[aria-label="Lists"] [data-task-id]').first()).toBeVisible();
      await blur(page);
    }
    const samples = (await probe(page)).open.slice(WARMUP);
    report("g b → backlog painted", samples, SAMPLES, OPEN_BUDGET_MS);
  });
});
