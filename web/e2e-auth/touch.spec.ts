import { expect, test } from "@playwright/test";
import { createTasksIn, sidebar, showLists, signedInPage } from "./session";

// Density (spec M2a 3.4): on a coarse pointer the checkbox keeps its visual box but has a 44px touch target.

test("on a touch device a press next to the checkbox toggles it", async ({ browser }) => {
  const { page: desktop } = await signedInPage(browser);
  const context = await browser.newContext({ baseURL: desktop.url(), isMobile: true, hasTouch: true, viewport: { width: 700, height: 800 } });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);
  await showLists(page);
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

  await createTasksIn(page, "Inbox", ["Walk"]);

  await page.getByRole("button", { name: "Walk", exact: true }).click({ trial: true }); // once the row stands still
  const box = (await page.getByRole("checkbox", { name: "Complete Walk" }).boundingBox())!;
  expect(box.width).toBeLessThan(26); // the visual box did not grow
  // 20px left and above the box's centre, inside the 44px target but outside the box: the press lands on its label.
  const x = box.x + box.width / 2 - 20;
  const y = box.y + box.height / 2 - 20;
  const hit = await page.evaluate(([px, py]) => document.elementFromPoint(px!, py!)?.closest("label")?.querySelector("input")?.getAttribute("aria-label"), [x, y]);
  expect(hit).toBe("Complete Walk");
  await page.touchscreen.tap(x, y);
  await expect(sidebar(page).getByRole("button", { name: "Completed (1)" })).toBeVisible();
  await context.close();
  await desktop.context().close();
});
