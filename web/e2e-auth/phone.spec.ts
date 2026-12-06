import { expect, test } from "@playwright/test";
import { calendar as calendarPane, compactEditor, createTasksIn, fullEditor, newTaskField, sidebar, signedInPage, taskRow } from "./session";

// The responsive shell (M2b spec §5.7): under 768 px one pane at a time, switched from the top bar;
// at desktop widths both panes are always there and there is no switch.

const hasHorizontalScroll = (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

test("on a phone the shell shows one pane at a time", async ({ browser }) => {
  const { page: desktop } = await signedInPage(browser);
  const context = await browser.newContext({
    baseURL: desktop.url(),
    isMobile: true,
    hasTouch: true,
    viewport: { width: 375, height: 812 },
  });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);

  const main = calendarPane(page);
  const paneSwitch = page.getByRole("radiogroup", { name: "Pane" });
  const lists = paneSwitch.getByRole("radio", { name: "Lists" });
  const calendar = paneSwitch.getByRole("radio", { name: "Calendar" });

  // Lists first: the sidebar fills the width, the calendar is hidden.
  await expect(lists).toBeChecked();
  await expect(sidebar(page)).toBeVisible();
  await expect(main).toBeHidden();
  const box = (await sidebar(page).boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(374);
  expect(await hasHorizontalScroll(page)).toBe(false);
  // The whole top bar fits: its last control ends inside the viewport, and the switch is not squeezed.
  const account = (await page.getByRole("button", { name: "Account menu" }).boundingBox())!;
  expect(account.x + account.width).toBeLessThanOrEqual(375);
  const switchBox = (await paneSwitch.boundingBox())!;
  expect(switchBox.x).toBeGreaterThanOrEqual(0);
  expect(switchBox.x + switchBox.width).toBeLessThanOrEqual(account.x);

  await calendar.tap();
  await expect(calendar).toBeChecked();
  await expect(main).toBeVisible();
  await expect(sidebar(page)).toBeHidden();
  expect(await hasHorizontalScroll(page)).toBe(false);

  await lists.tap();
  await expect(lists).toBeChecked();
  await expect(sidebar(page)).toBeVisible();
  await expect(main).toBeHidden();

  // Both panes stay mounted: the hidden one is still in the DOM.
  await calendar.tap();
  await expect(page.locator("aside[aria-label=Lists]")).toHaveAttribute("hidden", "");

  // The arrow keys move the choice, like any radio group.
  await calendar.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(lists).toBeChecked();
  await expect(lists).toBeFocused();
  await expect(sidebar(page)).toBeVisible();

  // A shortcut that needs the sidebar (`c`: new task) brings the Lists pane back first.
  await calendar.tap();
  await expect(sidebar(page)).toBeHidden();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("c");
  await expect(lists).toBeChecked();
  await expect(sidebar(page)).toBeVisible();
  await expect(newTaskField(page)).toBeFocused(); // the draft of the target list

  await context.close();

  // At desktop width: no switch, both panes visible.
  await expect(desktop.getByRole("radiogroup", { name: "Pane" })).toHaveCount(0);
  await expect(sidebar(desktop)).toBeVisible();
  await expect(calendarPane(desktop)).toBeVisible();
  expect(await hasHorizontalScroll(desktop)).toBe(false);
  await desktop.context().close();
});

test("a switch to the calendar and back keeps the sidebar's scroll position", async ({ browser }) => {
  const { page: desktop } = await signedInPage(browser);
  const context = await browser.newContext({
    baseURL: desktop.url(),
    isMobile: true,
    hasTouch: true,
    viewport: { width: 375, height: 600 },
  });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);

  await createTasksIn(page, "Inbox", Array.from({ length: 20 }, (_, i) => `Task ${i + 1}`));
  const scroller = sidebar(page).locator(".list");
  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(sidebar(page).getByRole("checkbox", { name: "Complete Task 20" })).toBeVisible();
  const kept = await scroller.evaluate((el) => el.scrollTop);
  expect(kept).toBeGreaterThan(0);

  const pane = page.getByRole("radiogroup", { name: "Pane" });
  await pane.getByRole("radio", { name: "Calendar" }).tap();
  await expect(sidebar(page)).toBeHidden();
  await pane.getByRole("radio", { name: "Lists" }).tap();
  await expect(sidebar(page)).toBeVisible();
  await expect(sidebar(page).getByRole("checkbox", { name: "Complete Task 20" })).toBeVisible();
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(kept);

  await context.close();
  await desktop.context().close();
});

test("on a phone a tap on a task opens the editor full screen, not as a popover", async ({ browser }) => {
  const { page: desktop } = await signedInPage(browser);
  const context = await browser.newContext({
    baseURL: desktop.url(),
    isMobile: true,
    hasTouch: true,
    viewport: { width: 375, height: 812 },
  });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);
  await createTasksIn(page, "Inbox", ["Gift"]);

  await taskRow(page, "Gift").getByRole("button", { name: "Gift", exact: true }).tap();
  const editor = fullEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Gift");
  await expect(compactEditor(page)).toHaveCount(0);
  // Full screen: the dialog fills the viewport, and there is no ⤢ to expand it further.
  const box = (await editor.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(374);
  expect(box.height).toBeGreaterThanOrEqual(811);
  await expect(editor.getByRole("button", { name: "Expand" })).toHaveCount(0);
  expect(await hasHorizontalScroll(page)).toBe(false);

  await editor.getByRole("button", { name: "Close" }).tap();
  await expect(fullEditor(page)).toHaveCount(0);
  await context.close();
  await desktop.context().close();
});

test("the pane switch keeps the keyboard focus: an arrow shows the calendar and the next one goes back", async ({ browser }) => {
  const { page: desktop } = await signedInPage(browser);
  const context = await browser.newContext({ baseURL: desktop.url(), viewport: { width: 375, height: 812 } });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  const paneSwitch = page.getByRole("radiogroup", { name: "Pane" });
  const lists = paneSwitch.getByRole("radio", { name: "Lists" });
  const calendar = paneSwitch.getByRole("radio", { name: "Calendar" });
  await lists.focus();
  await page.keyboard.press("ArrowRight");
  await expect(calendar).toBeChecked();
  await expect(calendarPane(page)).toBeVisible();
  await expect(calendar).toBeFocused(); // nav.calendar did not move the focus to the scroller
  await page.keyboard.press("ArrowLeft");
  await expect(lists).toBeChecked();
  await expect(sidebar(page)).toBeVisible();
  await context.close();
});
