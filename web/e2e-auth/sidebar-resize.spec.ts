import { expect, test, type Page } from "@playwright/test";
import { calendar, calendarControls, modKey, newTaskField, openTrash, ribbon, sidebar, showLists, signedInPage, trashPanel } from "./session";

// The right panel's width and hide (the sidebar polish): a drag handle on its left border (drag,
// ←/→, Home / End, double-click), `]` and the toolbar's toggle that hides and shows it, and the commands that
// need it showing it again. The width and the hide are per device (`localStorage`), so they survive
// a reload; a narrow screen has no handle and ignores the hide. Every test starts from its own
// `signedInPage` (a fresh user).

const handle = (page: Page) => page.getByRole("separator", { name: "Resize sidebar" });
// Both are the one toggle at the top bar's right edge (top bar controls 2026-11-30): it stays put whether the panel
// shows or not; its name ends with its key, `]`.
const hideButton = (page: Page) => page.getByRole("banner").getByRole("button", { name: /^Hide sidebar/ });
const showButton = (page: Page) => page.getByRole("banner").getByRole("button", { name: /^Show sidebar/ });
const widthOf = async (page: Page, panel = sidebar(page)) => Math.round((await panel.boundingBox())!.width);
const ribbonWidth = async (page: Page) => Math.round((await ribbon(page).boundingBox())!.width);
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("tp.sidebar") ?? "{}") as { width?: number; hidden?: boolean });
/** Focus on the page itself, so that a key reaches the app's shortcuts. */
const idle = (page: Page) => page.locator("body").click({ position: { x: 300, y: 5 } });

/** Drags the handle by `dx` px (negative: left) with the real mouse, in steps. */
async function dragBy(page: Page, dx: number) {
  const box = (await handle(page).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + 200;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 6 });
  await page.mouse.move(x + dx, y, { steps: 6 });
  await page.mouse.up();
}

test("dragging the handle resizes the panel, the calendar takes the rest, and the width survives a reload", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "320");
  expect(await widthOf(page)).toBe(320);
  const ribbon0 = await ribbonWidth(page);

  await dragBy(page, -100);
  await expect.poll(() => widthOf(page)).toBe(420);
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "420");
  expect(await stored(page)).toMatchObject({ width: 420 });
  await expect.poll(() => ribbonWidth(page)).toBe(ribbon0 - 100);

  // Held between the bounds.
  await dragBy(page, 600);
  await expect.poll(() => widthOf(page)).toBe(240);
  await dragBy(page, -900);
  await expect.poll(() => widthOf(page)).toBe(560);

  await dragBy(page, 140);
  await expect.poll(() => widthOf(page)).toBe(420);
  await page.reload();
  await expect(sidebar(page)).toBeVisible();
  expect(await widthOf(page)).toBe(420);
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "420");

  // The trash takes the same slot, with the same width.
  await openTrash(page);
  await expect(trashPanel(page)).toBeVisible();
  expect(await widthOf(page, trashPanel(page))).toBe(420);
});

test("the handle works from the keyboard and a double-click resets it", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await handle(page).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "336");
  expect(await widthOf(page)).toBe(336);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "304");
  await page.keyboard.press("Home");
  await expect.poll(() => widthOf(page)).toBe(240);
  await page.keyboard.press("End");
  await expect.poll(() => widthOf(page)).toBe(560);
  expect(await stored(page)).toMatchObject({ width: 560 });
  await handle(page).dblclick();
  await expect.poll(() => widthOf(page)).toBe(320);
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "320");
});

test("a drag takes no focus, and Esc mid-drag drops it without closing what is open (owner, 2026-11-22)", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const search = sidebar(page).getByRole("searchbox", { name: "Search tasks" });
  await search.focus();
  await dragBy(page, -80);
  await expect.poll(() => widthOf(page)).toBe(400);
  await expect(search).toBeFocused();
  await expect(handle(page)).not.toBeFocused();

  const box = (await handle(page).boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(x - 60, box.y + 200, { steps: 6 });
  await expect.poll(() => widthOf(page)).toBe(460); // the live width
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(() => widthOf(page)).toBe(400);
  expect(await stored(page)).toMatchObject({ width: 400 });
  await expect(search).toBeFocused();
});

test("a window too narrow for the widest panel keeps the calendar 360 px wide", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await page.setViewportSize({ width: 964, height: 800 }); // the side menu (64), the calendar (360), the widest panel (540)
  await handle(page).focus();
  await page.keyboard.press("End");
  await expect(handle(page)).toHaveAttribute("aria-valuemax", "540");
  await expect.poll(() => widthOf(page)).toBe(540);
  // The calendar's slot (its framed box and the frame's margins: the inset canvas, quiet UI polish) keeps 360 px.
  const slot = await calendar(page).evaluate((el) => {
    const main = el.closest("main")!;
    const s = getComputedStyle(main);
    return main.getBoundingClientRect().width + parseFloat(s.marginLeft) + parseFloat(s.marginRight);
  });
  expect(Math.round(slot)).toBe(360);
});

test("] hides and shows the whole panel; the top bar's toggle does the same and stays in its place at the bar's end; it survives a reload", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await expect(showButton(page)).toHaveCount(0);
  await expect(hideButton(page)).toHaveAccessibleName("Hide sidebar");
  await expect(hideButton(page)).toHaveAttribute("data-tip-key", "]"); // its key, in the app's tooltip
  await expect(calendarControls(page).getByRole("button", { name: /sidebar/i })).toHaveCount(0);
  await expect(sidebar(page).getByRole("button", { name: /sidebar/i })).toHaveCount(0);
  const at = (await hideButton(page).boundingBox())!;
  await idle(page);
  await page.keyboard.press("]");
  await expect(sidebar(page)).toBeHidden();
  await expect(handle(page)).toHaveCount(0);
  await expect(showButton(page)).toBeVisible();
  await expect(hideButton(page)).toHaveCount(0);
  // The toggle never moves when the panel hides or shows (owner, top bar polish 2026-11-20, `134abff0`); since top bar
  // controls 2026-11-30 it is the bar's last control, over the panel it shows.
  const moved = (await showButton(page).boundingBox())!;
  expect([Math.round(moved.x), Math.round(moved.y)]).toEqual([Math.round(at.x), Math.round(at.y)]);
  expect(await stored(page)).toMatchObject({ hidden: true });
  await expect.poll(() => ribbonWidth(page)).toBeGreaterThan(900);

  await page.reload();
  await expect(showButton(page)).toBeVisible();
  await expect(sidebar(page)).toBeHidden();

  await showButton(page).click();
  await expect(sidebar(page)).toBeVisible();
  await expect(showButton(page)).toHaveCount(0);
  const back = (await hideButton(page).boundingBox())!;
  expect([Math.round(back.x), Math.round(back.y)]).toEqual([Math.round(at.x), Math.round(at.y)]);
  expect(await stored(page)).toMatchObject({ hidden: false });

  await hideButton(page).click();
  await expect(sidebar(page)).toBeHidden();
  await idle(page);
  await page.keyboard.press("]");
  await expect(sidebar(page)).toBeVisible();
});

test("a command that needs the panel shows it again: ⌘F, c, g b, g t", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  const backlog = page.getByRole("complementary", { name: "Backlog" });
  const hide = async () => {
    await idle(page);
    await page.keyboard.press("]");
    await expect(page.locator("aside[data-surface=sidebar]")).toBeHidden();
    await idle(page);
  };

  await hide();
  await page.keyboard.press(`${mod}+f`);
  await expect(sidebar(page)).toBeVisible();
  await expect(sidebar(page).getByRole("searchbox", { name: "Search tasks" })).toBeFocused();

  await hide();
  await page.keyboard.press("c");
  await expect(sidebar(page)).toBeVisible();
  await expect(newTaskField(page)).toBeFocused();
  await page.keyboard.press("Escape");

  await hide();
  await page.keyboard.press("g");
  await page.keyboard.press("b");
  await expect(backlog).toBeVisible();
  // Hidden again with the backlog in it: `g b` shows it, it does not close the backlog.
  await hide();
  await page.keyboard.press("g");
  await page.keyboard.press("b");
  await expect(backlog).toBeVisible();

  await hide();
  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await expect(trashPanel(page)).toBeVisible();
  await idle(page);
  await page.keyboard.press("]");
  await expect(trashPanel(page)).toBeHidden();
  await expect(showButton(page)).toBeVisible();
});

test("a narrow screen has no resize handle and ignores the hide: the lists are always in reach", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await page.evaluate(() => localStorage.setItem("tp.sidebar", JSON.stringify({ width: 500, hidden: true })));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await showLists(page);
  await expect(handle(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /sidebar/i })).toHaveCount(0);
  expect(await widthOf(page)).toBe(390);
  // On a wide screen the stored values apply again.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(sidebar(page)).toBeHidden();
  await expect(showButton(page)).toBeVisible();
});
