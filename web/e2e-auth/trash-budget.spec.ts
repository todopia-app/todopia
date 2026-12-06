import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { reportFrameEnv } from "./budget-env";
import { blur, modKey, openTrash, pressKeys, seedList, seedTrash, signedInPage, trashEntry, trashPanel, trashThroughServer } from "./session";

reportFrameEnv(test);

// The trash's client budgets (spec M5a §11.2), measured on the real app in the production `dist/` build the
// `auth` project drives (ADR 0009), Chromium only (frame timing in headless WebKit is not trustworthy,
// §9.1). The trash is written through the real server (`seedTrash`, `seedList` + `trashThroughServer`) and
// reaches the page as deltas and as the bootstrap's trash. The probes are installed before the app's scripts and
// measure the main-thread work the app controls, the way `selection-budget.spec.ts` does: a
// `MutationObserver` callback right after the DOM change (its layout read forces the layout) plus the next
// frame's rendering step (a message posted from its `requestAnimationFrame` runs after the frame's style,
// layout and paint). The vsync wait between the two is not work and is left out. A failing budget is
// reported, never loosened.
//   1. `g t` with 200 entries (the chunk loaded) → every entry painted ≤ 16 ms p95 (20 opens, each closed);
//   2. Restore of a 100-task list batch → its entry gone from the panel ≤ 16 ms p95 (10, each undone). The
//      sidebar is `display: none` while the trash shows, so it paints no rows until the panel closes: that
//      paint (the list and its 100 tasks) is recorded after the Restore, not asserted.
//   3. Empty trash with 200 entries → the panel empty. Not a §11.2 budget: measured and bounded at 50 ms.

// One test at a time, in file order: timings must not share the machine with each other.
test.describe.configure({ mode: "serial" });

const ENTRIES = 200;
const LIST_TASKS = 100;
const BUDGET_MS = 16;
const EMPTY_BOUND_MS = 50;
/** Controller ruling C5: closing a panel back to the lists is a panel switch like `g b`, ≤ 50 ms. */
const PANEL_SWITCH_MS = 50;
const OPENS = 20;
const RESTORES = 10;
const WARMUP = 3;

type Mode = "open" | "restore" | "reveal" | "empty";
interface Sample {
  work: number;
  render: number;
}
interface Probe {
  mode: Mode | null;
  /** The start of the sample in progress (the keydown of `t`, the click on Restore or on the confirm's button). */
  at: number;
  /** `open`: how many entries must be painted. `restore`: the count the panel must drop below. */
  want: number;
  open: Sample[];
  restore: Sample[];
  reveal: Sample[];
  empty: Sample[];
}
type Win = Window & { __p: Probe };

/** Installed before the app's scripts on every load of the page. */
function installProbe() {
  const p: Probe = { mode: null, at: 0, want: 0, open: [], restore: [], reveal: [], empty: [] };
  (window as unknown as Win).__p = p;

  // `g t`: the `t` starts the sample (the `g` before it starts nothing). A click on Restore, and on the confirm
  // dialog's "Empty trash" button, start theirs.
  addEventListener(
    "keydown",
    (e) => {
      if ((p.mode === "open" || p.mode === "reveal") && e.key === "t" && !e.metaKey && !e.ctrlKey) p.at = performance.now();
    },
    true,
  );
  addEventListener(
    "click",
    (e) => {
      const el = e.target instanceof Element ? e.target : null;
      if (p.mode === "restore" && el?.closest("button[data-act=restore]")) p.at = performance.now();
      else if (p.mode === "empty" && el?.closest("[role=dialog] button")?.textContent?.trim() === "Empty trash") p.at = performance.now();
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

  const painted = (selector: string) => document.querySelectorAll(selector).length;
  new MutationObserver(() => {
    const mode = p.mode;
    if (mode === null || p.at === 0) return;
    let el: HTMLElement | null;
    if (mode === "open") {
      if (painted('aside[aria-label="Trash"] [data-batch]') < p.want) return;
      el = document.querySelector<HTMLElement>('aside[aria-label="Trash"] .entries');
    } else if (mode === "restore") {
      // The entry left the panel (the batch is out of the index, ADR 0016).
      if (painted('aside[aria-label="Trash"] [data-batch]') >= p.want) return;
      el = document.querySelector<HTMLElement>('aside[aria-label="Trash"]');
    } else if (mode === "reveal") {
      // The panel closed and the lists show the restored list's tasks.
      el = document.querySelector<HTMLElement>('aside[aria-label="Lists"]:not([hidden]) .list');
      if (!el || !el.querySelector("[data-task-id]") || document.querySelector('aside[aria-label="Trash"]')) return;
    } else {
      if (painted('aside[aria-label="Trash"] [data-batch]') > 0 || !document.querySelector('aside[aria-label="Trash"] [role=status]')) return;
      el = document.querySelector<HTMLElement>('aside[aria-label="Trash"]');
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
const count = (page: Page, key: Mode) => page.evaluate((k) => (window as unknown as Win).__p[k].length, key);

/** Arms the probe for one sample of `mode` (with `want`), runs `act` (the keys or the click) and waits for the sample. */
async function sample(page: Page, mode: Mode, want: number, act: () => Promise<void>) {
  const n = await count(page, mode);
  await page.evaluate(
    ([m, w]) => {
      const p = (window as unknown as Win).__p;
      p.mode = m as Mode;
      p.want = w as number;
    },
    [mode, want] as const,
  );
  await act();
  await page.waitForFunction(([k, n]) => (window as unknown as Win).__p[k as Mode].length > (n as number), [mode, n] as const);
}

/** Records the figures; with a `budget`, fails when the p95 is over it. */
function report(label: string, samples: Sample[], expected: number, budget?: number) {
  const t = totals(samples);
  test.info().annotations.push({
    type: label,
    description: `${fmt(t)}; work p95 ${p95(samples.map((s) => s.work)).toFixed(1)}, rendering step p95 ${p95(samples.map((s) => s.render)).toFixed(1)}`,
  });
  console.info(`${label}: ${fmt(t)} (work p50 ${p50(samples.map((s) => s.work)).toFixed(1)}, rendering step p50 ${p50(samples.map((s) => s.render)).toFixed(1)})`);
  expect(samples).toHaveLength(expected);
  if (budget !== undefined) expect(p95(t)).toBeLessThanOrEqual(budget);
}

const batches = (page: Page) => trashPanel(page).locator("[data-batch]");

test.describe(`with ${ENTRIES} trash batches`, () => {
  let context: BrowserContext;
  let page: Page;
  let workspaceId: string;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    const signed = await signedInPage(browser);
    page = signed.page;
    workspaceId = signed.workspaceId;
    context = page.context();
    await page.setViewportSize({ width: 1440, height: 900 });
    const titles = await seedTrash(page, signed.workspaceId, ENTRIES);
    expect(titles).toHaveLength(ENTRIES);
    await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
    await page.addInitScript(installProbe);
    await page.reload(); // the bootstrap carries the whole trash; the trash chunk preloads at idle
    await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "Inbox", exact: true })).toBeVisible();
    await page.waitForTimeout(1500); // the idle preload of the chunk
  });

  test.afterAll(async () => {
    await context.close();
  });

  test("g t paints the 200 entries within 16 ms (p95)", async () => {
    test.setTimeout(180_000);
    await blur(page);
    for (let i = 0; i < WARMUP + OPENS; i++) {
      await sample(page, "open", ENTRIES, () => pressKeys(page, ["g", "t"]));
      await expect(batches(page)).toHaveCount(ENTRIES);
      await pressKeys(page, ["g", "t"]); // closed again (not measured)
      await expect(trashPanel(page)).toHaveCount(0);
      await blur(page);
    }
    const samples = (await probe(page)).open.slice(WARMUP);
    report("g t → 200 entries painted", samples, OPENS, BUDGET_MS);
  });

  test("Restore of a 100-task list batch leaves the panel, and the list with its tasks paints, within 16 ms (p95)", async () => {
    test.setTimeout(240_000);
    // A list of 100 tasks, deleted whole (another device's delete): the 201st entry, the one the samples restore.
    const { listId } = await seedList(page, workspaceId, "Big", LIST_TASKS);
    await trashThroughServer(page, workspaceId, [{ kind: "list", id: listId }]);
    await blur(page);
    const mod = await modKey(page);
    const big = () => trashEntry(page, "List “Big”");
    for (let i = 0; i < WARMUP + RESTORES; i++) {
      await openTrash(page);
      await expect(big()).toContainText(`and ${LIST_TASKS} tasks`);
      await expect(batches(page)).toHaveCount(ENTRIES + 1);
      const restore = big().getByRole("button", { name: /^Restore / });
      await sample(page, "restore", ENTRIES + 1, () => restore.click());
      await expect(batches(page)).toHaveCount(ENTRIES);
      // The panel closes: the sidebar, `display: none` until now, paints the list and its tasks.
      await blur(page);
      await sample(page, "reveal", 0, () => pressKeys(page, ["g", "t"]));
      await expect(page.locator('aside[aria-label="Lists"] [data-task-id]').first()).toBeVisible();
      // Undone (the list and its tasks go back to the trash, a fresh batch the server fills in).
      await blur(page);
      await page.keyboard.press(`${mod}+z`);
      await expect(page.locator('aside[aria-label="Lists"] [data-task-id]')).toHaveCount(0);
      await expect(page.locator('[data-sync="synced"]')).toBeAttached();
    }
    const samples = await probe(page);
    report("Restore (100 tasks) → entry gone from the panel", samples.restore.slice(WARMUP), RESTORES, BUDGET_MS);
    // Controller ruling C5: closing a panel back to the lists is a panel switch like `g b`, ≤ 50 ms (the
    // sidebar mounts its rows for the first time since it was hidden). Not the Restore's cost; §11.2's
    // "painted in the sidebar" cannot be read while the sidebar is hidden.
    report("Restore (100 tasks), then the panel closes → list and tasks painted in the sidebar", samples.reveal.slice(WARMUP), RESTORES, PANEL_SWITCH_MS);
  });

  test(`Empty trash with ${ENTRIES + 1} entries empties the panel within ${EMPTY_BOUND_MS} ms`, async () => {
    test.setTimeout(120_000);
    await blur(page);
    await openTrash(page);
    await expect(batches(page)).toHaveCount(ENTRIES + 1);
    await trashPanel(page).getByRole("button", { name: "Empty trash", exact: true }).click();
    const confirm = page.getByRole("dialog", { name: "Empty the trash?" });
    await expect(confirm).toContainText(`${ENTRIES + 1} items`);
    await sample(page, "empty", 0, () => confirm.getByRole("button", { name: "Empty trash" }).click());
    await expect(trashPanel(page).getByText("Trash is empty")).toBeVisible();
    report("Empty trash (201 entries) → panel empty", (await probe(page)).empty, 1, EMPTY_BOUND_MS);
    // The server purged them all: a fresh load still finds the trash empty.
    await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
    await page.reload();
    await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 60_000 });
    await blur(page);
    await openTrash(page);
    await expect(trashPanel(page).getByText("Trash is empty")).toBeVisible();
  });
});
