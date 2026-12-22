import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { calendar, createAccount, devCalendarSeed, frame, openAccountPage, ribbon } from "./session";

// External calendars end to end (spec 2026-11-27 §5.2, §5.3, ADR 0045) over the real stack: `worker dev-calendar-seed`
// writes a connected Google account with five days of meetings through the sync engine; the calendar shows them beside
// tasks, a switch on one device hides a calendar on another, and an event is never dragged.

const box = async (l: Locator) => (await l.boundingBox())!;
const events = (page: Page) => calendar(page).locator("[data-event-id]");
const standups = (page: Page) => events(page).filter({ has: page.locator('button[aria-label^="Daily standup,"]') });

async function seeded(browser: Browser) {
  const account = await createAccount();
  devCalendarSeed(account.email);
  const page = await openAccountPage(browser, account);
  return { account, page };
}

test("seeded meetings appear on the calendar", async ({ browser }) => {
  const { page } = await seeded(browser);
  await expect(standups(page).first()).toBeAttached({ timeout: 10_000 });
  await expect(standups(page).first().locator("button")).toHaveAccessibleName(/, Meetings$/);
  await expect(standups(page).first().locator('input[type="checkbox"]')).toHaveCount(0);
});

test("hiding a calendar hides it on a second page", async ({ browser }) => {
  const { account, page } = await seeded(browser);
  const second = await openAccountPage(browser, account);
  await expect(standups(page).first()).toBeAttached({ timeout: 10_000 });
  await expect(standups(second).first()).toBeAttached({ timeout: 10_000 });
  await page.getByRole("button", { name: "Calendars", exact: true }).click();
  const win = page.getByRole("dialog", { name: "Calendars" });
  await win.locator("[data-calendar-id]").filter({ hasText: "Meetings" }).getByRole("checkbox").click();
  await expect(win).toBeVisible(); // the window stays open across toggles
  await expect(standups(page)).toHaveCount(0);
  await expect(standups(second)).toHaveCount(0, { timeout: 10_000 });
});

test("an event cannot be dragged", async ({ browser }) => {
  const { page } = await seeded(browser);
  const card = standups(page).first();
  await expect(card).toBeAttached({ timeout: 10_000 });
  // In the middle: the app opens at the present hour, and in the afternoon the card would lie under the header.
  await card.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }));
  await frame(page);
  const before = await box(card);
  expect(await card.evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)), [before.x + before.width / 2, before.y + before.height / 2] as const)).toBe(true);
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + 120, before.y + 90, { steps: 10 });
  await frame(page);
  await page.mouse.up();
  await frame(page);
  expect(await box(card)).toEqual(before);
  await expect(ribbon(page).locator(".ghost")).toHaveCount(0);
  await expect(ribbon(page).locator(".draft")).toHaveCount(0);
});

test("a task can be drawn beside a meeting", async ({ browser }) => {
  const { page } = await seeded(browser);
  const card = standups(page).first();
  await expect(card).toBeAttached({ timeout: 10_000 });
  const date = await card.evaluate((el) => el.closest<HTMLElement>(".day[data-date]")!.dataset.date!);
  // The meeting 300 px below the grid's top, so the half hour above it is grid, not the all-day header.
  await card.evaluate((el) => {
    const grid = el.closest<HTMLElement>(".ribbon")!;
    grid.scrollTop += el.getBoundingClientRect().top - grid.getBoundingClientRect().top - 300;
  });
  await frame(page);
  // From the empty slot half an hour above the meeting, down across it.
  const c = await box(card);
  const x = c.x + c.width / 2;
  await page.mouse.move(x, c.y - 30);
  await page.mouse.down();
  await page.mouse.move(x, c.y - 24, { steps: 2 });
  await page.mouse.move(x, c.y + 60, { steps: 8 });
  await frame(page);
  await page.mouse.up();
  const draft = ribbon(page).locator(".draft input");
  await expect(draft).toBeFocused();
  await page.keyboard.type("Prep");
  await page.keyboard.press("Enter");
  const task = calendar(page).locator(`.day[data-date="${date}"] .card`).filter({ hasText: "Prep" });
  await expect(task).toHaveCount(1, { timeout: 10_000 });
  // Side by side: both in two columns.
  await expect.poll(() => card.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--columns"))).toBe("2");
  await expect.poll(() => task.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--columns"))).toBe("2");
});

test("a click on empty grid closes the event popover and draws nothing; Esc closes it, not the backlog behind it", async ({ browser }) => {
  const { page } = await seeded(browser);
  const card = standups(page).first();
  await expect(card).toBeAttached({ timeout: 10_000 });
  await card.evaluate((el) => {
    const grid = el.closest<HTMLElement>(".ribbon")!;
    grid.scrollTop += el.getBoundingClientRect().top - grid.getBoundingClientRect().top - 300;
  });
  await frame(page);
  const popover = page.getByRole("dialog", { name: /^Daily standup$/ });
  await card.locator("button").click();
  await expect(popover).toBeVisible();
  // An empty slot two hours below the meeting, in its column.
  const c = await box(card);
  await page.mouse.click(c.x + c.width / 2, c.y + 120);
  await expect(popover).toHaveCount(0);
  await expect(ribbon(page).locator(".draft")).toHaveCount(0);

  // With the backlog open in the side panel, Esc closes the popover and leaves the backlog.
  await page.keyboard.press("g");
  await page.keyboard.press("b");
  const backlog = page.getByRole("complementary").filter({ hasText: "Backlog" });
  await expect(backlog.first()).toBeVisible();
  await card.locator("button").click();
  await expect(popover).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await expect(backlog.first()).toBeVisible();
});

