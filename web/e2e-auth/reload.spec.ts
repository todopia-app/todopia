import { expect, test } from "@playwright/test";
import { calendar, createTasksIn, onDevice, openEditor, setSchedule, signedInPage, todayIso } from "./session";

// A reload shows the plan, not an empty app first (owner 2026-12-22): every frame from the start on is sampled.

test("a reload never claims to be offline or a first run while the device's data loads", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  // A dated task: the calendar is not a first run.
  await createTasksIn(page, "Inbox", ["Standup"]);
  await setSchedule(page, await openEditor(page, "Standup"), { preset: "Today" });
  await page.keyboard.press("Escape");
  await expect(calendar(page).getByText("Standup")).toBeVisible();
  await expect(page.locator('[data-sync="synced"][data-pending="0"]')).toHaveCount(1);

  // The device's own copy has the date too: until then a reload rightly starts from the older one.
  const day = await todayIso(page);
  await expect.poll(() => onDevice(page, "task", day)).toBe(true);

  await page.addInitScript(() => {
    const seen = ((window as unknown as { seen: Set<string> }).seen = new Set<string>());
    const sample = () => {
      const label = document.querySelector("[data-sync]")?.textContent?.trim();
      if (label) seen.add(label);
      if (document.querySelector(".first-run")) seen.add("first run");
      requestAnimationFrame(sample);
    };
    sample();
  });
  await page.reload();
  await expect(calendar(page).getByText("Standup")).toBeVisible();
  await expect(page.locator('[data-sync="synced"]')).toHaveCount(1);
  expect(await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen])).toEqual([]);
  await page.context().close();
});

test("the parts loaded ahead (the editor, the picker) wait until the planner is on the screen", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector('[data-testid="shell"]')) return;
      performance.mark("planner");
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  const ahead = () =>
    page.evaluate(() => {
      const chunks = performance.getEntriesByType("resource").filter((r) => /\/(task-editor|list-picker|editor)-[^/]*\.js$/.test(r.name));
      const planner = performance.getEntriesByName("planner")[0]?.startTime ?? Infinity;
      return { chunks: chunks.length, early: chunks.filter((r) => r.startTime < planner).map((r) => r.name) };
    });
  await expect.poll(async () => (await ahead()).chunks).toBeGreaterThanOrEqual(3);
  expect((await ahead()).early).toEqual([]);
  await page.context().close();
});
