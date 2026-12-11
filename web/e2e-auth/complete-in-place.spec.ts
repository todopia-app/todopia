import { expect, test } from "@playwright/test";
import {
  addDays,
  bar,
  blur,
  calendar,
  calendarControls,
  cardOn,
  createAllDayTask,
  createTasksIn,
  createTimedTasks,
  dayColumn,
  leftDate,
  sidebar,
  signedInPage,
  todayIso,
} from "./session";

// Owner 2026-12-11 (a production bug): a box ticked on Saturday's calendar card took the task to Friday, today (the
// morning's "completed tasks move to today", removed the same day). On the real stack, with a new user's settings row
// (its retired `done_keeps_date` false: the value that moved tasks), a completion never moves a task: a card or a bar
// ticked on another day stays on that day at its time, after a reload too (the server's row), and an undated task
// completed in the lists stays off the calendar.

test("a box ticked on another day's card or bar completes the task there; an undated task completed in the lists stays undated", async ({
  browser,
}) => {
  const { page, workspaceId } = await signedInPage(browser);
  const today = await todayIso(page);
  const [yesterday, tomorrow] = [addDays(today, -1), addDays(today, 1)];
  await createTimedTasks(
    page,
    workspaceId,
    [{ date: tomorrow, minute: 12 * 60 + 15, dur: 75 }],
    "Prod check",
  );
  await createTimedTasks(
    page,
    workspaceId,
    [{ date: yesterday, minute: 9 * 60, dur: 60 }],
    "Review",
  );
  await createAllDayTask(page, workspaceId, "Groceries", tomorrow);
  await createTasksIn(page, "Inbox", ["Walk"]);

  // Yesterday, today and tomorrow on screen: Day view on today, a day back, then 3 days (they keep the left day).
  const showAroundToday = async () => {
    await blur(page);
    await page.keyboard.press("d");
    await page.keyboard.press("t");
    await expect.poll(() => leftDate(page), { timeout: 5000 }).toBe(today);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => leftDate(page), { timeout: 5000 }).toBe(yesterday);
    await page.keyboard.press("m");
    await expect(
      calendarControls(page).getByRole("button", { name: /^Calendar view/ }),
    ).toHaveText("3 days");
  };
  await showAroundToday();

  const later = cardOn(page, tomorrow, "Prod check");
  const earlier = cardOn(page, yesterday, "Review");
  const groceries = bar(page, "Groceries");
  // A card's and a bar's name say their day and time ("Prod check …, Sat 12 Dec, 12:15–13:30"): what must not change.
  const name = (item: typeof later) =>
    item.locator("button.open").getAttribute("aria-label");
  const names = {
    later: await name(later),
    earlier: await name(earlier),
    groceries: await name(groceries),
  };

  for (const item of [later, earlier, groceries]) {
    await item.getByRole("checkbox").click();
    await expect(item.getByRole("checkbox")).toBeChecked();
  }
  const inPlace = async () => {
    await expect(later).toHaveCount(1);
    await expect(earlier).toHaveCount(1);
    await expect(dayColumn(page, today).locator(".card")).toHaveCount(0);
    expect({
      later: await name(later),
      earlier: await name(earlier),
      groceries: await name(groceries),
    }).toEqual(names);
    for (const item of [later, earlier, groceries])
      await expect(item.getByRole("checkbox")).toBeChecked();
  };
  await inPlace();

  // An undated task completed in the lists: done, and still on no day.
  await sidebar(page).getByRole("checkbox", { name: "Complete Walk" }).click();
  await expect(
    sidebar(page).getByRole("checkbox", { name: "Mark Walk as not done" }),
  ).toBeChecked();
  await expect(
    calendar(page).getByRole("checkbox", { name: /Walk/ }),
  ).toHaveCount(0);

  // What the server stored: the same after a reload.
  await page.reload();
  await expect(calendar(page)).toBeVisible();
  await showAroundToday();
  await inPlace();
  await expect(
    calendar(page).getByRole("checkbox", { name: /Walk/ }),
  ).toHaveCount(0);
  await page.context().close();
});
