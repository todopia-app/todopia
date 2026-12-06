import { expect, test, type Page } from "@playwright/test";
import { modKey, sidebar, signedInPage } from "./session";

// The motto (Motto 2026-11-20): one line of the user's own text in the middle of the top bar, edited in
// place, synced (`user_settings.motto`), one undo step per save, "Edit motto" in ⌘K, hidden on a phone.

const line = (page: Page) => page.getByRole("button", { name: "Motto", exact: true });
const field = (page: Page) => page.getByRole("textbox", { name: "Motto", exact: true });

async function write(page: Page, text: string): Promise<void> {
  await line(page).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press(`${await modKey(page)}+a`);
  if (text === "") await page.keyboard.press("Backspace");
  else await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await expect(line(page)).toHaveText(text || "Write your motto…");
}

test("the motto is written in place, survives a reload, undoes one save at a time and opens from ⌘K", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await expect(line(page)).toHaveText("Write your motto…");

  await write(page, "not to win, but not to lose");
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(line(page)).toHaveText("not to win, but not to lose");

  await write(page, "keep going");
  await page.keyboard.press(`${await modKey(page)}+z`);
  await expect(line(page)).toHaveText("not to win, but not to lose");

  await page.keyboard.press(`${await modKey(page)}+k`);
  await page.getByRole("combobox", { name: "Search or run a command" }).fill("Edit motto");
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("not to win, but not to lose");
  await page.keyboard.press("Escape");
  await expect(line(page)).toHaveText("not to win, but not to lose");
  await page.context().close();
});

test("the motto is not shown on a phone", async ({ browser }) => {
  const { page: desktop } = await signedInPage(browser);
  await write(desktop, "stay calm");
  const context = await browser.newContext({ baseURL: desktop.url(), isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);
  await expect(page.getByText("stay calm")).toHaveCount(0);
  await expect(line(page)).toHaveCount(0);
  await context.close();
  await desktop.context().close();
});

test("only an empty motto has a ×; hiding it says where it comes back, and Undo or ⌘Z brings it back", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const hide = page.getByRole("button", { name: "Hide motto" });
  const notice = page.getByText("Motto hidden. Show it again in Settings.");

  await write(page, "keep going");
  await line(page).hover();
  await expect(hide).toHaveCount(0);

  // Cleared, the line gets its ×.
  await write(page, "");
  await line(page).hover();
  await hide.click();
  await expect(line(page)).toHaveCount(0);
  await expect(notice).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(line(page)).toHaveText("Write your motto…");
  await expect(notice).toHaveCount(0);

  await line(page).hover();
  await hide.click();
  await expect(line(page)).toHaveCount(0);
  await page.keyboard.press(`${await modKey(page)}+z`);
  await expect(line(page)).toHaveText("Write your motto…");
  await page.context().close();
});
