import { expect, test, type Page } from "@playwright/test";
import { createTasksIn, modKey, sidebar, signedInPage } from "./session";

// The completion moment ("Sparks", spec 2026-11-18-completion-moment §1; ruling R9): completing a task
// here keeps its row in the open list, checked, while the box springs, the check draws in and the rays
// fly, and then the row moves to "Completed".
// Under `prefers-reduced-motion: reduce` nothing animates and the row moves at once.

const rows = (page: Page) => sidebar(page).locator("[data-task-id]");

/**
 * Records every CSS animation that starts on the page from now on (a second call starts over), with
 * whether the "Completed" section was on screen at that moment (it is not while the first completed
 * row still lingers in the open list).
 */
async function recordAnimations(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __animations?: { name: string; completedShown: boolean }[] };
    const listening = w.__animations !== undefined;
    w.__animations = [];
    if (listening) return;
    document.addEventListener(
      "animationstart",
      (e) => {
        const completedShown = [...document.querySelectorAll("button")].some((b) => b.textContent?.includes("Completed ("));
        w.__animations!.push({ name: (e as AnimationEvent).animationName, completedShown });
      },
      true,
    );
  });
}
const animations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __animations: { name: string; completedShown: boolean }[] }).__animations);
/** The moment's animations (Svelte scopes keyframe names, e.g. `svelte-abc123-spring`). */
const moment = async (page: Page) => (await animations(page)).filter((a) => /spring|draw|ray/.test(a.name));
/** How many times the box's spring started (anchored on the scoped keyframe name: the Set of names cannot see a double play). */
const springs = async (page: Page) => (await animations(page)).filter((a) => /(^|-)spring$/.test(a.name)).length;

async function createWalk(page: Page) {
  await createTasksIn(page, "Inbox", ["Walk"]);
  await expect(rows(page)).toHaveText(["Walk"]);
}

/** Opens "Completed (1)" and checks the row's end state: checked, its title whole (no strike, owner 2026-11-24). */
async function expectCompletedWalk(page: Page) {
  const completed = sidebar(page).getByRole("button", { name: "Completed (1)" });
  await expect(completed).toBeVisible();
  await completed.click();
  await expect(page.getByRole("checkbox", { name: "Mark Walk as not done" })).toBeChecked();
  await expect(sidebar(page).getByRole("button", { name: "Walk", exact: true })).toHaveCSS("text-decoration-line", "none");
  await expect(sidebar(page).getByRole("button", { name: "Walk", exact: true }).locator(".strike")).toHaveCount(0);
}

test("completing a task plays the moment in the open list, then the row moves to Completed", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createWalk(page);
  await recordAnimations(page);
  await page.getByRole("checkbox", { name: "Complete Walk" }).click();

  // The checked box of the row that is still in the open list springs, draws its check in and flies its rays.
  await expect.poll(async () => [...new Set((await moment(page)).map((a) => a.name.match(/spring|draw|ray/)![0]))].sort()).toEqual(["draw", "ray", "spring"]);
  for (const a of await moment(page)) expect(a.completedShown).toBe(false);

  // Then it moves: gone from the open list, shown in Completed.
  await expect(rows(page)).toHaveCount(0);
  expect(await springs(page)).toBe(1); // the box sprang once, not once per mount of the lingering row
  await recordAnimations(page); // a box that mounts checked (the section opening) does not animate
  await expectCompletedWalk(page);
  expect(await moment(page)).toEqual([]);
  await page.context().close();
});

test("under reduced motion nothing animates and the row moves at once", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await createWalk(page);
  await recordAnimations(page);
  await page.getByRole("checkbox", { name: "Complete Walk" }).click();
  // No linger: by the time the click has been handled, the row has left the open list. An immediate
  // `count()` on purpose, not an auto-retrying assertion: retrying would also pass after a linger.
  expect(await rows(page).count()).toBe(0);
  await expectCompletedWalk(page);
  expect(await animations(page)).toEqual([]);
  await page.context().close();
});

/**
 * Watches the sidebar from now on (Completed collapsed): whether a checked box ever showed in the
 * open list (only a lingering row is checked there) and whether "Completed (" ever showed.
 */
async function watchSidebar(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __seen: { lingered: boolean; completed: boolean } };
    w.__seen = { lingered: false, completed: false };
    const aside = document.querySelector('aside[aria-label="Lists"]')!;
    const look = () => {
      if (aside.querySelector("[data-task-id] input:checked")) w.__seen.lingered = true;
      if ([...aside.querySelectorAll("button")].some((b) => b.textContent?.includes("Completed ("))) w.__seen.completed = true;
    };
    new MutationObserver(look).observe(aside, { subtree: true, childList: true, attributes: true, characterData: true });
    look();
  });
}
const seen = (page: Page) => page.evaluate(() => (window as unknown as { __seen: { lingered: boolean; completed: boolean } }).__seen);

test("undo during the linger keeps the row in the open list, unchecked; it never reaches Completed", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await createWalk(page);
  await watchSidebar(page);
  // Click and undo in one page script, one frame apart, so the undo lands inside the linger
  // whatever the test machine's speed (two Playwright round trips could take longer than it).
  const lingeredBeforeUndo = await page.getByRole("checkbox", { name: "Complete Walk" }).evaluate(async (box, meta) => {
    (box as HTMLInputElement).click();
    await new Promise((r) => requestAnimationFrame(r));
    const lingering = document.querySelector("[data-task-id] input:checked") !== null;
    const key = { key: "z", bubbles: true, cancelable: true, metaKey: meta, ctrlKey: !meta };
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", key));
    return lingering;
  }, mod === "Meta");
  expect(lingeredBeforeUndo).toBe(true);
  await expect(page.getByRole("checkbox", { name: "Complete Walk" })).not.toBeChecked();
  // Past the end of the linger (590 ms): the row is still in place and Completed never showed.
  await page.evaluate(() => new Promise((r) => setTimeout(r, 700)));
  await expect(rows(page)).toHaveText(["Walk"]);
  await expect(page.getByRole("checkbox", { name: "Complete Walk" })).not.toBeChecked();
  expect((await seen(page)).completed).toBe(false);
  await page.context().close();
});

test("a completion from another page moves at once, with no animation there", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createWalk(page);
  const other = await page.context().newPage();
  await other.goto("/app/");
  await expect(rows(other)).toHaveText(["Walk"]);

  await watchSidebar(page);
  await recordAnimations(page);
  await other.getByRole("checkbox", { name: "Complete Walk" }).click();
  await expect(sidebar(page).getByRole("button", { name: "Completed (1)" })).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  expect((await seen(page)).lingered).toBe(false); // never shown checked in the open list
  expect(await moment(page)).toEqual([]);
  await page.context().close();
});
