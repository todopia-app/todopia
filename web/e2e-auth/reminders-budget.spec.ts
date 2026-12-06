import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { reportFrameEnv } from "./budget-env";
import { addDays, blur, browserWeekStart, card, compactEditor, createAccount, devCreateTimedTasks, devSeedTasks, leftDate, openAccountPage, openDatePanel, scheduleChip, undo } from "./session";

reportFrameEnv(test);

// The reminders budget (spec M5c §11.2), measured on the real app in the production `dist/` build the `auth`
// project drives (ADR 0009), Chromium only (frame timing in headless WebKit is not trustworthy, §9.1): a preset
// chosen from "+ Add reminder" in the date panel of a task among 10 000 → the next paint ≤ 16 ms p95 (20 samples,
// each undone). The probe is the one of `repeat-budget.spec.ts`: a `MutationObserver` callback right after the DOM
// change (its layout read forces the layout), plus the next frame's rendering step (a message posted from its
// `requestAnimationFrame` runs after the frame's style, layout and paint); the vsync wait between the two is not
// work and is left out. The change that counts is the reminder's chip appearing in the panel. A failing budget is
// reported, never loosened.

const TASKS = 10_000;
const P95_MS = 16;
const ADDS = 20;
const WARMUP = 3;

interface Probe {
  armed: boolean;
  at: number;
  /** The number of reminder chips before the click: the sample ends when there are more. */
  chips: number;
  samples: Array<{ work: number; render: number }>;
}
type Win = Window & { __p: Probe };

const CHIPS = "[role=group][aria-label=Reminders] .chip";

/** Installed before the app's scripts on every load of the page. */
function installProbe(chipsSelector: string) {
  const p: Probe = { armed: false, at: 0, chips: 0, samples: [] };
  (window as unknown as Win).__p = p;
  addEventListener(
    "click",
    (e) => {
      if (p.armed && (e.target as Element | null)?.closest("[role=menuitem]")) p.at = performance.now();
    },
    true,
  );
  new MutationObserver(() => {
    if (!p.armed || p.at === 0) return;
    if (document.querySelectorAll(chipsSelector).length <= p.chips) return;
    p.armed = false;
    document.querySelector(chipsSelector)?.getBoundingClientRect(); // style and layout of everything changed so far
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

const sampleCount = (page: Page) => page.evaluate(() => (window as unknown as Win).__p.samples.length);

test.describe.configure({ mode: "serial" });

test.describe("with 10 000 tasks", () => {
  let context: BrowserContext;
  let page: Page;
  let title: string;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    const account = await createAccount();
    const titles = await devSeedTasks(account, TASKS);
    expect(titles).toHaveLength(TASKS);
    let week = "";
    page = await openAccountPage(browser, account, {
      context: { viewport: { width: 1440, height: 900 } },
      push: { permission: "granted" },
      beforeGoto: async (_ctx, p) => {
        week = await browserWeekStart(p);
        const day = addDays(week, 1);
        await devCreateTimedTasks(p, account, [{ date: day, minute: 10 * 60, dur: 30 }], "Remind");
        title = `Remind ${day} #1`;
      },
    });
    context = page.context();
    await blur(page);
    await expect.poll(() => leftDate(page)).toBe(week);
    await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
    await page.addInitScript(installProbe, CHIPS);
    await page.reload();
    await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
    await expect(card(page, title)).toHaveCount(1, { timeout: 30_000 });
  });

  test.afterAll(async () => {
    await context.close();
  });

  test("a preset added in the date panel paints its chip within 16 ms (p95)", async () => {
    test.setTimeout(180_000);
    await card(page, title).getByRole("button", { name: new RegExp(`^${title},`) }).click();
    const editor = compactEditor(page);
    await expect(editor).toBeVisible();
    for (let i = 0; i < WARMUP + ADDS; i++) {
      const panel = await openDatePanel(page);
      const chips = await page.locator(CHIPS).count();
      const n = await sampleCount(page);
      await panel.getByRole("button", { name: "+ Add reminder" }).click();
      await page.evaluate((chips) => {
        const p = (window as unknown as Win).__p;
        p.chips = chips;
        p.armed = true;
      }, chips);
      await page.getByRole("menuitem", { name: /^15 min before$/ }).click();
      await page.waitForFunction((n) => (window as unknown as Win).__p.samples.length > n, n);
      // The panel's session is one undo step: closed, then undone.
      await page.keyboard.press("Escape");
      await expect(scheduleChip(editor)).toHaveAccessibleName(/, 1 reminder$/);
      await undo(page);
      await expect(scheduleChip(editor)).not.toHaveAccessibleName(/reminder/);
    }
    const samples = (await page.evaluate(() => (window as unknown as Win).__p.samples)).slice(WARMUP);
    const total = samples.map((s) => s.work + s.render);
    test.info().annotations.push({
      type: "a reminder added in the date panel",
      description: `${fmt(total)}; work p95 ${p95(samples.map((s) => s.work)).toFixed(1)}, rendering step p95 ${p95(samples.map((s) => s.render)).toFixed(1)}`,
    });
    console.info(`reminder added → chip painted: ${fmt(total)} (work p50 ${p50(samples.map((s) => s.work)).toFixed(1)}, rendering step p50 ${p50(samples.map((s) => s.render)).toFixed(1)})`);
    expect(samples).toHaveLength(ADDS);
    expect(p95(total)).toBeLessThanOrEqual(P95_MS);
  });
});
