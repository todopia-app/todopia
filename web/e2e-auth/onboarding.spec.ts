import { expect, test, type Page } from "@playwright/test";
import { createAccount, modKey, openAccountPage, signedInPage } from "./session";

// The welcome tour (onboarding spec §5): a new account sees it once after its first sign-in, on any device; Skip tour,
// a card's button or the last card closes it for good; ⌘K "Welcome tour" reopens it; dev accounts have seen it.

const tour = (page: Page) => page.getByRole("dialog", { name: "Welcome to todopia" });
const shell = (page: Page) => page.locator("[data-testid=shell]");

test("a new account sees the tour once: Skip tour closes it for good, on this device and another", async ({ browser }) => {
  const account = await createAccount("shown", { onboarding: true });
  const page = await openAccountPage(browser, account);
  await expect(tour(page)).toBeVisible();
  await expect(tour(page).getByRole("button", { name: "Next" })).toBeFocused();
  await tour(page).getByRole("button", { name: "Skip tour" }).click();
  await expect(tour(page)).toBeHidden();

  await page.reload();
  await expect(shell(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Motto", exact: true })).toBeVisible();
  await expect(tour(page)).toBeHidden();

  // The flag is synced: another browser signed in to the same account does not show it either.
  const other = await openAccountPage(browser, { ...account, session: (await createAccount("shown", { onboarding: true, email: account.email })).session });
  await expect(other.getByRole("button", { name: "Motto", exact: true })).toBeVisible();
  await expect(tour(other)).toBeHidden();
  await other.context().close();
  await page.context().close();
});

test("⌘K Welcome tour reopens it on an account that has seen it; closing keeps it closed", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await expect(tour(page)).toBeHidden();
  await page.keyboard.press(`${await modKey(page)}+k`);
  await page.getByRole("combobox", { name: "Search or run a command" }).fill("Welcome tour");
  await page.keyboard.press("Enter");
  await expect(tour(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tour(page)).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "Motto", exact: true })).toBeVisible();
  await expect(tour(page)).toBeHidden();
  await page.context().close();
});

test("Import from TickTick on its card closes the tour for good and opens Settings → Import", async ({ browser }) => {
  const { page } = await signedInPage(browser, { onboarding: true });
  await expect(tour(page)).toBeVisible();
  await tour(page).getByRole("button", { name: "Bring your tasks" }).click();
  await tour(page).getByRole("button", { name: "Import from TickTick" }).click();
  await expect(tour(page)).toBeHidden();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByText("Settings → Backup → Generate backup.")).toBeVisible();
  await page.reload();
  await expect(settings).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await expect(tour(page)).toBeHidden();
  await page.context().close();
});
