import { expect, test } from "@playwright/test";
import { reportFrameEnv } from "./budget-env";
import { createList, createTasksIn, modKey, outline, sidebar, signedInPage, taskRow } from "./session";

reportFrameEnv(test);

// The drag budget (spec M2b §5.4, §12; ruling R6): with 500 tasks in 5 lists, no frame of a drag
// takes longer than 20 ms, auto-scroll through the tree and the drop's own commit included.

const MAX_FRAME_MS = 20;
const LISTS = ["List 1", "List 2", "List 3", "List 4", "List 5"];
const PER_LIST = 100;

test("a 2-second drag across a tree of 500 tasks, auto-scroll included, keeps every frame under 20 ms", async ({ browser }) => {
  test.setTimeout(180_000);
  const { page } = await signedInPage(browser);
  await page.setViewportSize({ width: 1000, height: 800 });
  for (const name of LISTS) await createList(page, name);
  for (const [i, name] of LISTS.entries()) {
    await createTasksIn(
      page,
      name,
      Array.from({ length: PER_LIST }, (_, n) => `T${i + 1}-${String(n + 1).padStart(3, "0")}`),
    );
  }
  const scroller = sidebar(page).locator(".list");
  await scroller.evaluate((el) => (el.scrollTop = 0));
  await expect(taskRow(page, "T1-001")).toBeVisible();
  // Everything the sync engine was still writing is out of the way before the measurement.
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  // The rows mounted at the top of the tree, before and after the drop (the drop is a real move).
  const topRows = async () => {
    await scroller.evaluate((el) => (el.scrollTop = 0));
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    return outline(page);
  };
  const initial = await topRows();

  const view = (await scroller.boundingBox())!;
  const source = (await taskRow(page, "T1-003").boundingBox())!;
  const x = view.x + 100;
  await page.mouse.move(x, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 3, source.y + source.height / 2 + 8, { steps: 2 });
  await expect(scroller).toHaveAttribute("data-drop", /ok|none/);

  // Frame deltas of `requestAnimationFrame`, from the first frame after this call on (that frame
  // has no predecessor, so it gives no delta).
  await page.evaluate(() => {
    const w = window as unknown as { deltas: number[]; recording: boolean; maxScroll: number };
    const list = document.querySelector("aside[aria-label=Lists] .list")!;
    w.deltas = [];
    w.maxScroll = 0;
    w.recording = true;
    let last: number | undefined;
    const tick = (t: number) => {
      if (last !== undefined) w.deltas.push(t - last);
      last = t;
      w.maxScroll = Math.max(w.maxScroll, list.scrollTop);
      if (w.recording) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  // The script (2 s): down into the bottom auto-scroll zone and hold, back up across the tree to
  // the top zone and hold. `y(t)` in px from the scroller's top edge.
  const bottom = view.height - 6;
  const top = 6;
  const y = (t: number) => {
    if (t < 0.2) return source.y - view.y + ((bottom - (source.y - view.y)) * t) / 0.2;
    if (t < 1.5) return bottom;
    if (t < 1.7) return bottom + ((top - bottom) * (t - 1.5)) / 0.2;
    return top;
  };
  const t0 = Date.now();
  let elapsed = 0;
  while ((elapsed = (Date.now() - t0) / 1000) < 2) {
    await page.mouse.move(x, view.y + y(elapsed));
    await page.waitForTimeout(8);
  }
  const scrolledAtEnd = await scroller.evaluate((el) => el.scrollTop);
  // The drop commits through the store and rebuilds the rows: that frame counts too.
  await page.mouse.up();
  await expect(scroller).not.toHaveAttribute("data-drop", /.*/);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r())))));
  const { deltas, maxScroll } = await page.evaluate(() => {
    const w = window as unknown as { deltas: number[]; recording: boolean; maxScroll: number };
    w.recording = false;
    return { deltas: w.deltas, maxScroll: w.maxScroll };
  });

  const max = Math.max(...deltas);
  test.info().annotations.push({
    type: "drag budget",
    description: `${deltas.length} frames, max ${max.toFixed(1)} ms, scrollTop max ${Math.round(maxScroll)}, at the end ${Math.round(scrolledAtEnd)}`,
  });
  expect(deltas.length).toBeGreaterThan(60); // it really recorded the drag (~120 frames in 2 s)
  // It travelled through the tree: down by auto-scroll (500 rows of 32 px are far more than the window), then back up.
  expect(maxScroll).toBeGreaterThan(1000);
  expect(scrolledAtEnd).toBeLessThan(maxScroll);
  expect(max).toBeLessThanOrEqual(MAX_FRAME_MS);
  // The drop wrote something (a budget measured on a no-op drop would prove nothing): the top of
  // the tree changed, and ⌘Z puts it back.
  await expect.poll(topRows).not.toEqual(initial);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(`${await modKey(page)}+z`);
  await expect.poll(topRows).toEqual(initial);
  await page.context().close();
});
