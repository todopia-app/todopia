import { expect, test, type Locator, type Page } from "@playwright/test";
import { reportFrameEnv } from "./budget-env";
import { compactEditor, createTasksIn, openEditor, signedInPage, taskRow } from "./session";

reportFrameEnv(test);

// The task editor's budgets (spec M2c §10.2), measured in the production `dist/` build the `auth`
// project drives (ADR 0009), with the editor chunk already loaded:
//   - opening the compact editor on a task without a description: p95 <= 16 ms until the popover
//     and its editable description (the TipTap field) are mounted and laid out,
//   - opening it on a task with a 10 KB description: p95 <= 50 ms until the same point,
//   - typing in a 10 KB description: no main-thread task over 16 ms per keystroke (the 1 s save included).
// A failing budget is reported, never loosened.

const OPEN_EMPTY_P95_MS = 16;
const OPEN_10KB_P95_MS = 50;
const TYPING_TASK_MS = 16;
const OPENS = 30;
const WARMUP = 3;

/** The compact editor's popover: the non-modal dialog holding the task's title field (not a picker or a menu). */
const SHELL = '[role=dialog]:not([aria-modal="true"]):has(textarea[aria-label="Task title"])';
/** The description's TipTap field is mounted in it. */
const EDITABLE = `${SHELL} [contenteditable="true"]`;

interface Probe {
  samples: number[];
  shellInFirstFrame: boolean[];
}
type Win = Window & { __probe: Probe };

/**
 * From a click on a task's title (a capture-phase listener) to the editable description being in
 * the DOM and laid out (a `MutationObserver` callback, which runs right after the DOM change,
 * forces the layout and stops the clock): the main-thread cost of the open, the part the app
 * controls. Left out on purpose: the vsync wait before the next paint (up to one 16.7 ms frame in
 * every sample, whatever the app does), the paint itself, and pointer handlers that run before
 * `click` (the drag layer's); the headroom is large next to the budgets. That the popover is
 * there for the first frame is checked separately (`shellInFirstFrame`: at the first
 * `requestAnimationFrame` after the click the popover has a box).
 */
async function installOpenProbe(page: Page) {
  await page.evaluate(
    ({ editable, shell }) => {
      const w = window as unknown as Win;
      w.__probe = { samples: [], shellInFirstFrame: [] };
      let t0: number | undefined;
      addEventListener(
        "click",
        (e) => {
          if (!(e.target instanceof Element) || !e.target.closest("[data-task-id] button[data-drag-handle]")) return;
          t0 = performance.now();
          requestAnimationFrame(() => {
            const r = document.querySelector(shell)?.getBoundingClientRect();
            w.__probe.shellInFirstFrame.push(!!r && r.width > 0 && r.height > 0);
          });
        },
        true,
      );
      new MutationObserver(() => {
        const field = t0 === undefined ? null : document.querySelector(editable);
        if (!field) return;
        field.getBoundingClientRect(); // forces style and layout of everything mounted so far
        w.__probe.samples.push(performance.now() - t0!);
        t0 = undefined;
      }).observe(document.body, { childList: true, subtree: true });
    },
    { editable: EDITABLE, shell: SHELL },
  );
}

const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!;
const fmt = (xs: number[]) => `n=${xs.length}, p50 ${[...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!.toFixed(1)} ms, p95 ${p95(xs).toFixed(1)} ms, max ${Math.max(...xs).toFixed(1)} ms`;

/** Opens and closes the compact editor on `title` `n` times; returns the probe's samples after `WARMUP` throw-away opens. */
async function measureOpens(page: Page, title: string, n: number): Promise<{ samples: number[]; inFrame: boolean[] }> {
  const button = taskRow(page, title).getByRole("button", { name: title, exact: true });
  for (let i = 0; i < WARMUP + n; i++) {
    await button.click();
    // Both the sample and the first-frame check (a frame after the click) are in before the close.
    await page.waitForFunction(
      (count) => {
        const probe = (window as unknown as Win).__probe;
        return probe.samples.length >= count && probe.shellInFirstFrame.length >= count;
      },
      i + 1,
    );
    await page.keyboard.press("Escape");
    await expect(compactEditor(page)).toHaveCount(0);
  }
  const probe = await page.evaluate(() => (window as unknown as Win).__probe);
  return { samples: probe.samples.slice(WARMUP), inFrame: probe.shellInFirstFrame.slice(WARMUP) };
}

/** About 10 KB of markdown (headings, bullets, paragraphs) typed into the description of `title`, then saved. */
async function seedDescription(page: Page, title: string): Promise<Locator> {
  const editor = await openEditor(page, title);
  const description = editor.getByRole("textbox", { name: "Description" });
  await description.click();
  const sentence = "The quick brown fox jumps over the lazy dog while the planner keeps every task in order. ";
  for (let section = 0; section < 8; section++) {
    await page.keyboard.type(`## Section ${section + 1}`);
    await page.keyboard.press("Enter");
    for (let item = 0; item < 3; item++) {
      await page.keyboard.type(item === 0 ? "- First point of the list" : "Next point of the list");
      await page.keyboard.press("Enter");
    }
    await page.keyboard.press("Enter"); // leaves the list
    for (let p = 0; p < 3; p++) {
      await page.keyboard.insertText(sentence.repeat(5).trim());
      await page.keyboard.press("Enter");
    }
  }
  expect((await description.innerText()).length).toBeGreaterThan(10_000);
  await page.keyboard.press("Escape"); // saves
  await expect(compactEditor(page)).toHaveCount(0);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  return description;
}

test("the compact editor opens on a task without a description within 16 ms (p95)", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Plain"]);
  await openEditor(page, "Plain"); // loads the editor chunk and warms the path
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  await installOpenProbe(page);

  const { samples, inFrame } = await measureOpens(page, "Plain", OPENS);
  test.info().annotations.push({ type: "open budget (no description)", description: fmt(samples) });
  expect(samples).toHaveLength(OPENS);
  expect(inFrame).toEqual(Array(OPENS).fill(true)); // the popover is on screen in the first frame
  expect(p95(samples)).toBeLessThanOrEqual(OPEN_EMPTY_P95_MS);
  await page.context().close();
});

test("the compact editor opens on a task with a 10 KB description within 50 ms (p95)", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Big"]);
  await seedDescription(page, "Big");
  await installOpenProbe(page);

  const { samples, inFrame } = await measureOpens(page, "Big", OPENS);
  test.info().annotations.push({ type: "open budget (10 KB description)", description: fmt(samples) });
  expect(samples).toHaveLength(OPENS);
  expect(inFrame).toEqual(Array(OPENS).fill(true));
  expect(p95(samples)).toBeLessThanOrEqual(OPEN_10KB_P95_MS);
  await page.context().close();
});

test("typing in a 10 KB description never blocks the main thread for more than 16 ms, its 1 s save included", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Big"]);
  await seedDescription(page, "Big");
  const editor = await openEditor(page, "Big");
  const description = editor.getByRole("textbox", { name: "Description" });
  await description.click();

  // The main thread's busy time comes from Chromium's own `TaskDuration` counter (CDP
  // `Performance.getMetrics`, the sum of the wall time of every task on the page's main thread),
  // read after each keystroke and every 50 ms through the 1 s pause and the save that follows it.
  // An interval's busy time is an upper bound of the longest task in it, so staying under 16 ms
  // proves "no task over 16 ms per keystroke". The other ways do not measure that here: `longtask`
  // reports only tasks of 50 ms and more; Event Timing runs until the next paint, so each entry
  // carries the vsync wait; and a message-passing heartbeat sees the compositor's commit stalls
  // (clusters of 10-19 ms gaps that a one-line document shows as well), not the page's work.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const busyMs = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration")!.value * 1000;
  await page.keyboard.type("warm-up ", { delay: 50 }); // the first keystrokes run cold code: not measured

  const intervals: number[] = [];
  let before = await busyMs();
  const sample = async () => {
    const now = await busyMs();
    intervals.push(now - before);
    before = now;
  };
  const typed = "Typing at a steady pace in a long description.";
  for (const ch of typed) {
    await page.keyboard.type(ch);
    await page.waitForTimeout(45);
    await sample();
  }
  const keystrokes = intervals.length;
  for (let i = 0; i < 30; i++) {
    // 1.5 s: the 1 s pause ends and the save (serialise, command, mutation) runs inside it
    await page.waitForTimeout(50);
    await sample();
  }
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();

  const max = Math.max(...intervals);
  test.info().annotations.push({
    type: "typing budget (10 KB description)",
    description: `${keystrokes} keystrokes + 30 pause intervals; busiest interval ${max.toFixed(1)} ms, busiest keystroke ${Math.max(...intervals.slice(0, keystrokes)).toFixed(1)} ms`,
  });
  expect(keystrokes).toBeGreaterThanOrEqual(30);
  expect(max).toBeLessThanOrEqual(TYPING_TASK_MS);
  await page.context().close();
});
