import { expect, test } from "@playwright/test";
import { accountMenu, calendar, createAccount, createList, groupBy, listRow, newTaskField, openAccountPage, openNewTask, ribbon, modKey, showLists, sheetHandle, signedInPage, expectGrouping } from "./session";

// Navigation commands and their focus targets (M4a spec §4.3): `g i` reveals the Inbox, `g c` the
// calendar; two-key sequences never start in a text field. Every test starts from its own
// `signedInPage` (a fresh user).

test("Go to Inbox from the palette over the settings lands home with the Inbox row focused and the new-task field aimed at the Inbox", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  // Aim the target at Work, so that landing on the Inbox is a visible change: `c` opens Work's draft.
  await listRow(page, "Work").getByRole("button", { name: /^(Collapse|Expand) / }).focus();
  await expect(await openNewTask(page)).toHaveAttribute("placeholder", "Add a task to Work");
  await page.keyboard.press("Escape");
  await expect(newTaskField(page)).toHaveCount(0);

  await accountMenu(page, "Settings");
  await expect(page).toHaveURL(/\/app\/settings$/);
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible(); // over the planner, focus inside it

  // `⌘K` works over the settings dialog (bare-key sequences do not: keys in a dialog are typing).
  await page.keyboard.press(`${await modKey(page)}+k`);
  await expect(page.locator('[data-overlay="palette"]')).toBeVisible();
  await page.keyboard.type("Go to Inbox");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/app\/$/);
  await expect(listRow(page, "Inbox").getByRole("button", { name: "Inbox", exact: true })).toBeFocused();
  await expect(await openNewTask(page)).toHaveAttribute("placeholder", "Add a task to Inbox");
  await page.keyboard.press("Escape");
  await page.context().close();
});

test("g i in Priority grouping switches to List and focuses the Inbox row", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await groupBy(page, "Priority");
  await expect(listRow(page, "Inbox")).toHaveCount(0);

  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expectGrouping(page, "List");
  await expect(listRow(page, "Inbox").getByRole("button", { name: "Inbox", exact: true })).toBeFocused();
  await page.context().close();
});

test("g c on a phone shows the calendar pane; on a desktop it focuses the calendar's scroller", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  // Wide: both panes are there; the scroller takes focus.
  await listRow(page, "Inbox").getByRole("button", { name: "Inbox", exact: true }).focus();
  await page.keyboard.press("g");
  await page.keyboard.press("c");
  await expect(ribbon(page)).toBeFocused();
  // Programmatic focus draws no ring on the scroller.
  expect(await ribbon(page).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");

  await page.setViewportSize({ width: 390, height: 844 });
  await showLists(page);
  await expect(calendar(page)).toBeHidden();

  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("g");
  await page.keyboard.press("c");
  await expect(sheetHandle(page)).toHaveAccessibleName(/^Show the lists/);
  await expect(calendar(page)).toBeVisible();
  await expect(ribbon(page)).toBeFocused();
  await page.context().close();
});

test("a g typed in a text field starts no sequence: the i outside it does nothing", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await listRow(page, "Work").getByRole("button", { name: /^(Collapse|Expand) / }).focus();
  const field = await openNewTask(page);
  await expect(field).toHaveAttribute("placeholder", "Add a task to Work");

  await page.keyboard.type("g");
  await page.locator("body").click({ position: { x: 5, y: 5 } }); // out of the field (blur with text creates the task "g" and closes the draft)
  await expect(newTaskField(page)).toHaveCount(0);
  await page.keyboard.press("i");
  await expect(listRow(page, "Inbox").getByRole("button", { name: "Inbox", exact: true })).not.toBeFocused();
  // The target is still Work: no sequence ran.
  await listRow(page, "Work").getByRole("button", { name: /^(Collapse|Expand) / }).focus();
  await expect(await openNewTask(page)).toHaveAttribute("placeholder", "Add a task to Work");
  await page.context().close();
});

test("⌘K finds a settings section by what it holds and opens it; g s opens the settings on the last section", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const settings = page.getByRole("dialog", { name: "Settings" });
  const palette = page.locator('[data-overlay="palette"]');
  await page.locator("body").click({ position: { x: 1, y: 300 } }); // focus on the page

  // The empty palette offers one "Settings" row, no section rows.
  await page.keyboard.press(`${await modKey(page)}+k`);
  await expect(palette.getByRole("option", { name: /^Settings\b/ })).toHaveCount(1);
  await page.keyboard.type("password");
  await expect(palette.getByRole("option").first()).toContainText("Settings: Account");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/app\/settings$/);
  await expect(settings.getByRole("heading", { name: "Account", level: 3 })).toBeVisible();

  // Over the open settings the palette switches the section.
  await page.keyboard.press(`${await modKey(page)}+k`);
  await page.keyboard.type("notifications");
  await palette.getByRole("option", { name: /Settings: Reminders/ }).click();
  await expect(settings.getByRole("heading", { name: "Reminders", level: 3 })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/app\/$/);
  await page.locator("body").click({ position: { x: 1, y: 300 } });
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(settings.getByRole("heading", { name: "Reminders", level: 3 })).toBeVisible();
  await page.context().close();
});

test("the settings dialog leaves the planner as it was: the sidebar keeps its place and the bar keeps its toggle", async ({ browser }) => {
  // Owner 2026-11-30: over the settings the sidebar's toggle vanished, so the avatar jumped into its place.
  const { page } = await signedInPage(browser);
  await page.setViewportSize({ width: 1000, height: 628 }); // the owner's window
  const bar = page.locator("header");
  const sidebar = page.getByRole("complementary", { name: "Lists" });
  const settings = page.getByRole("dialog", { name: "Settings" });

  for (const name of ["Hide sidebar", "Show sidebar"]) {
    const toggle = bar.getByRole("button", { name });
    await expect(toggle).toBeVisible();
    const shown = name === "Hide sidebar";
    await expect(sidebar).toBeVisible({ visible: shown });
    const before = {
      sidebar: shown ? await sidebar.boundingBox() : null,
      calendar: await calendar(page).boundingBox(),
      toggle: await toggle.boundingBox(),
      account: await bar.getByRole("button", { name: "Account menu" }).boundingBox(),
    };

    await page.getByTestId("nav-rail").getByRole("button", { name: "Settings" }).click();
    await expect(settings).toBeVisible();
    // Nothing under the dialog moves, and the toggle keeps its look (lit while the panel shows).
    await expect(toggle).toBeVisible();
    if (shown) await expect(toggle).toHaveClass(/\bactive\b/);
    else await expect(toggle).not.toHaveClass(/\bactive\b/);
    await expect(sidebar).toBeVisible({ visible: shown });
    if (shown) expect(await sidebar.boundingBox()).toEqual(before.sidebar);
    expect(await calendar(page).boundingBox()).toEqual(before.calendar);
    expect(await toggle.boundingBox()).toEqual(before.toggle);
    expect(await bar.getByRole("button", { name: "Account menu" }).boundingBox()).toEqual(before.account);

    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/app\/$/);
    expect(await toggle.boundingBox()).toEqual(before.toggle);
    if (shown) await toggle.click(); // the second round with the sidebar hidden
  }
  await page.context().close();
});

test("on a new device the side menu comes with the account's settings at once: the planner beside it does not glide past the window", async ({ browser }) => {
  const page = await openAccountPage(browser, await createAccount(), {
    // The bar's right edge in every frame from the one the menu comes in.
    beforeGoto: async (context) => {
      await context.addInitScript(() => {
        const edges: number[] = ((window as unknown as { __edges: number[] }).__edges = []);
        const look = () => {
          if (document.querySelector("[data-testid=nav-rail]")) edges.push(document.querySelector("header")!.getBoundingClientRect().right);
          if (edges.length < 30) requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
    },
  });
  const edges = () => page.evaluate(() => (window as unknown as { __edges: number[] }).__edges);
  await expect.poll(async () => (await edges()).length).toBe(30);
  expect([...new Set(await edges())]).toEqual([page.viewportSize()!.width]);

  // Unfolding is the person's own doing: there the planner glides with the menu, and the two end side by side.
  const rail = page.getByTestId("nav-rail");
  const folded = (await calendar(page).boundingBox())!;
  await rail.getByRole("button", { name: "Unfold the menu" }).click();
  await expect.poll(async () => (await calendar(page).boundingBox())!.x).toBeGreaterThan(folded.x + 100);
  await expect.poll(async () => page.locator("header").first().evaluate((e) => e.getBoundingClientRect().right)).toBe(page.viewportSize()!.width);
  await page.context().close();
});
