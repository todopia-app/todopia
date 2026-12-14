import { expect, test } from "@playwright/test";
import { messageFor } from "../src/lib/commands/messages";
import { accountMenu, createTasksIn, databaseNames, holdSync, mailsTo, modKey, sidebar, signedInPage, signInHeading, waitForCode, openSettings } from "./session";

// Account commands through the real UI (spec M1c §5, §6.2). Each test starts from its own
// `signedInPage`; the deletion is the suite's only delete request (see auth.spec.ts for the budget).

const DELETE_SUBJECT = "Confirm deleting your todopia account";

test("sign out with an unsynced change asks first; Cancel keeps everything", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  // Unsynced, deterministically: after the reload the engine runs from IndexedDB on a socket that
  // never completes its handshake, so the new task's push cannot leave and it stays pending. The
  // page itself stays online: the question and its dialog are lazy chunks, and offline before the
  // idle preload (a busy machine) they could not load, so nothing asked. The idle preload never
  // runs here, so the chunks load on demand, as for a sign-out right after the page opens.
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 0;
  });
  await holdSync(page);
  await page.reload();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0); // the Inbox, from IndexedDB
  await createTasksIn(page, "Inbox", ["Not synced yet"]);

  await accountMenu(page, "Sign out");
  const dialog = page.getByRole("dialog", { name: "Sign out?" });
  await expect(dialog).toContainText("1 change hasn't synced yet");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);

  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  const task = sidebar(page).getByRole("button", { name: "Not synced yet", exact: true });
  await expect(task).toBeVisible();
  // The undo history survived too.
  await page.keyboard.press(`${await modKey(page)}+z`);
  await expect(task).toHaveCount(0);
  await page.context().close();
});

test("sign out of all devices asks, then shows the sign-in", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await accountMenu(page, "Sign out of all devices");
  const dialog = page.getByRole("dialog", { name: "Sign out of all devices?" });
  await dialog.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(signInHeading(page)).toBeVisible();
  await page.context().close();
});

test("delete the account with the emailed code", async ({ browser }) => {
  const { page, email } = await signedInPage(browser);
  await expect.poll(() => databaseNames(page)).toContain("todopia");

  await openSettings(page, "Account");
  await page.getByRole("button", { name: "Delete account…" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete account" });
  await expect(dialog).toContainText(`We sent a code to ${email}.`);
  const { code } = await waitForCode(email, DELETE_SUBJECT);

  await dialog.getByLabel("Code").fill(code);
  await dialog.getByRole("button", { name: "Delete forever" }).click();
  await expect(signInHeading(page)).toBeVisible();
  await expect.poll(() => databaseNames(page)).not.toContain("todopia");
  expect(mailsTo(email, DELETE_SUBJECT)).toHaveLength(1);
  await page.context().close();
});

test("the result of an OAuth link flow is a notice, and the query goes", async ({ browser }) => {
  const { page } = await signedInPage(browser);

  await page.goto("/app/?linked=github");
  await expect(page.getByText("GitHub linked")).toBeVisible();
  await expect(page).toHaveURL(/\/app\/$/);

  await page.goto("/app/?error=oauth_identity_taken");
  await expect(page.getByText(messageFor("oauth_identity_taken"))).toBeVisible();
  await expect(page).toHaveURL(/\/app\/$/);
  await page.context().close();
});

test("the account menu opens on the account's card: its letter, the email's name and the email; the sign-outs below", async ({ browser }) => {
  const { page, email } = await signedInPage(browser);
  const trigger = page.getByRole("button", { name: "Account menu" });
  await expect(trigger).toHaveText(email[0]!.toUpperCase());
  await trigger.click();
  const menu = page.getByRole("menu");
  // The card (owner 2026-11-30) is not a row: the first row takes the focus.
  await expect(menu.getByText(email, { exact: true })).toBeVisible();
  await expect(menu.getByText(email.split("@")[0]!, { exact: true })).toBeVisible();
  const names = await menu.getByRole("menuitem").evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label") ?? r.querySelector(".label")?.textContent));
  expect(names).toEqual(["Theme", "Settings", "Sign out", "Sign out of all devices"]);
  await expect(menu.getByRole("menuitem", { name: "Theme", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await page.context().close();
});
