import { expect, test, type Page } from "@playwright/test";
import { ICLOUD_PASSWORD, icloudPath, linkReads, publishCalendar, serveLink, type FakeEvent } from "./fake-calendars";
import { calendar, createAccount, openAccountPage } from "./session";

// A calendar by its link end to end (spec 2026-12-20 §3, §7, ADR 0084) over the real stack: Outlook's form, the server
// reading the published file from the fake host, its events on the calendar, a change that arrives by itself, the link
// that stops being a calendar, and the removal on every device.

const card = (page: Page, title: string) => calendar(page).locator("[data-event-id]").filter({ has: page.locator(`button[aria-label^="${title},"]`) });
/** Today at `time`, as the browser's zone has it. */
const today = (time: string) => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${time}`;
};

test("Outlook connects by its link, follows its changes and is removed everywhere", async ({ browser }) => {
  const account = await createAccount();
  const page = await openAccountPage(browser, account);
  const second = await openAccountPage(browser, account);
  const path = `/owa/calendar/${account.userId}/calendar.ics`;
  const review: FakeEvent = { uid: "review", title: "Design review", start: today("10:00") };
  await publishCalendar(path, "Work", [review]);
  await serveLink(`/owa/calendar/${account.userId}/calendar.html`, "<!DOCTYPE html><html></html>");

  await page.getByRole("button", { name: "Calendars", exact: true }).click();
  const win = page.getByRole("dialog", { name: "Calendars" });
  await win.getByRole("button", { name: "Connect Outlook" }).click();
  const field = win.getByRole("textbox", { name: "ICS link" });
  await expect(field).toBeFocused();

  // The HTML link instead of the ICS one: said beside the field, the text kept.
  await field.fill(`https://outlook.office365.com/owa/calendar/${account.userId}/calendar.html`);
  await win.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(win.getByRole("alert")).toContainText("opens a web page");
  await field.fill(`https://outlook.office365.com${path}`);
  await page.keyboard.press("Enter");
  await expect(field).toHaveCount(0, { timeout: 10_000 });
  await expect(win.getByRole("checkbox", { name: /Work/ })).toBeVisible({ timeout: 10_000 });

  await expect(card(page, "Design review")).toBeAttached({ timeout: 10_000 });
  await expect(card(second, "Design review")).toBeAttached({ timeout: 10_000 });

  // A change at the source arrives by itself.
  await publishCalendar(path, "Work", [{ ...review, title: "Design review (moved)", start: today("14:00") }]);
  await expect(card(second, "Design review (moved)")).toBeAttached({ timeout: 15_000 });
  await expect(card(second, "Design review")).toHaveCount(0);

  // A link that became a sign-in page empties nothing.
  await serveLink(path, "<!DOCTYPE html><html>Sign in</html>");
  await expect.poll(() => linkReads(path), { timeout: 15_000 }).toBe(1); // a failed read is tried again a minute later
  await second.reload(); // what the server holds now
  await expect(card(second, "Design review (moved)")).toBeAttached({ timeout: 10_000 });
  await expect(card(page, "Design review (moved)")).toBeAttached();
  await publishCalendar(path, "Work", [review]);

  // Removed: the calendar and its events leave both devices.
  await win.getByRole("button", { name: "Work options" }).click();
  await page.getByRole("menuitem", { name: "Remove…" }).click();
  await page.getByRole("dialog", { name: "Remove Work?" }).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(calendar(page).locator("[data-event-id]")).toHaveCount(0, { timeout: 10_000 });
  await expect(calendar(second).locator("[data-event-id]")).toHaveCount(0, { timeout: 10_000 });
});

test("iCloud connects with an app-specific password, follows a change and is disconnected", async ({ browser }) => {
  const account = await createAccount();
  const page = await openAccountPage(browser, account);
  await publishCalendar(icloudPath(account.email), "Home", [{ uid: "dinner", title: "Dinner", start: today("10:00") }]);

  await page.getByRole("button", { name: "Calendars", exact: true }).click();
  const win = page.getByRole("dialog", { name: "Calendars" });
  await win.getByRole("button", { name: "Connect iCloud Calendar" }).click();
  await win.getByRole("textbox", { name: "Apple Account email" }).fill(account.email);
  const password = win.getByLabel("App-specific password");
  await password.fill("not-the-real-ones");
  await page.keyboard.press("Enter");
  await expect(win.getByRole("alert")).toContainText("not an app-specific password");
  await password.fill("aaaa-bbbb-cccc-dddd");
  await page.keyboard.press("Enter");
  await expect(win.getByRole("alert")).toContainText("Apple didn't accept");
  await password.fill(ICLOUD_PASSWORD);
  await page.keyboard.press("Enter");
  await expect(win.getByRole("checkbox", { name: /Home/ })).toBeVisible({ timeout: 10_000 });
  await expect(card(page, "Dinner")).toBeAttached({ timeout: 10_000 });

  await publishCalendar(icloudPath(account.email), "Home", [{ uid: "dinner", title: "Late dinner", start: today("14:00") }]);
  await expect(card(page, "Late dinner")).toBeAttached({ timeout: 15_000 });

  await win.getByRole("button", { name: `${account.email} options` }).click();
  await page.getByRole("menuitem", { name: /^Disconnect/ }).click();
  await page.getByRole("dialog", { name: /^Disconnect/ }).getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(calendar(page).locator("[data-event-id]")).toHaveCount(0, { timeout: 10_000 });
});

test("⌘K offers Outlook and opens the window on its steps", async ({ browser }) => {
  const page = await openAccountPage(browser, await createAccount());
  await expect(calendar(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("outlook");
  await page.getByRole("option", { name: "Connect Outlook…" }).click();
  await expect(page.getByRole("dialog", { name: "Calendars" }).getByRole("textbox", { name: "ICS link" })).toBeVisible();
});
