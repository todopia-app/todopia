import { expect, test } from "@playwright/test";
import { createTasksIn, sidebar, signedInPage } from "./session";

// `Menu` positioning and structure (spec M2b §5.2) through two app menus: the task row's context
// menu (opened at a point) and the sidebar's More menu (anchored, with labelled groups).

test("menu: a context menu near the bottom edge flips above the pointer, and a resize keeps it open and inside", async ({
  browser,
}) => {
  const { page } = await signedInPage(browser);
  await page.setViewportSize({ width: 900, height: 1200 });
  await createTasksIn(page, "Inbox", ["One"]);
  const title = page.getByRole("button", { name: "One", exact: true });
  const menu = page.getByRole("menu");
  const openAt = async (y: number) => {
    await title.evaluate((el, y) => {
      el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: y }));
    }, y);
    await expect(menu).toBeVisible();
  };

  // The task menu's own height, measured first (it grows with the task commands), so the viewport below has room
  // for all of it above the pointer and none below it.
  await openAt(10);
  const height = (await menu.boundingBox())!.height;
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  const vh = Math.ceil(height) + 100;
  await page.setViewportSize({ width: 900, height: vh });

  // A context menu at a point 30px above the bottom edge: there is no room below it.
  const y = vh - 30;
  await openAt(y);
  const inside = async () => {
    const box = (await menu.boundingBox())!;
    const vp = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
    return box;
  };
  const box = await inside();
  expect(box.y + box.height).toBeLessThanOrEqual(y); // flipped: it ends above the pointer

  // A resize does not close it, and it stays on screen.
  await page.setViewportSize({ width: 360, height: 300 });
  await expect(menu).toBeVisible();
  await expect.poll(async () => (await menu.boundingBox())!.y + (await menu.boundingBox())!.height).toBeLessThanOrEqual(300);
  await inside();
  await page.context().close();
});

test("menu: a header wraps the items under it in a labelled group; arrows still cross rows", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await sidebar(page).getByRole("button", { name: "More" }).click();
  const groupBy = page.getByRole("group", { name: "Group by" });
  const view = page.getByRole("group", { name: "View" });
  const panels = page.getByRole("group", { name: "Panels" });
  await expect(groupBy).toBeVisible();
  await expect(view).toBeVisible();
  await expect(panels).toBeVisible();
  const groupByItems = groupBy.getByRole("menuitem");
  const n = await groupByItems.count();
  expect(n).toBeGreaterThanOrEqual(2);
  // The first item has focus; Down walks rows and crosses the next header into the next group; End goes to the last.
  await expect(groupByItems.first()).toBeFocused();
  for (let i = 1; i < n; i++) {
    await page.keyboard.press("ArrowDown");
    await expect(groupByItems.nth(i)).toBeFocused();
  }
  await page.keyboard.press("ArrowDown");
  await expect(view.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(panels.getByRole("menuitem").last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.context().close();
});
