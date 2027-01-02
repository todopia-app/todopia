import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { AUTH_ORIGIN } from "./stack";
import { bar, blur, calendar, card, createAllDayTask, fullEditor, inboxListId, listRow, modKey, notice, signedInPage, taskRow, todayIso, undo } from "./session";

// The pages beside the calendar (ADR 0096, 0097) against the real server: what is written on them is kept, reaches the
// person's other devices and comes back with ⌘Z; the side menu; a start where the person left.

const COVER = readFileSync(fileURLToPath(new URL("../e2e/fixtures/covers/fixture-1.jpg", import.meta.url)));

const rail = (page: Page) => page.getByTestId("nav-rail");
const lifePage = (page: Page, name: string) => page.getByRole("main", { name, exact: true });
/** Goes to a page by the side menu. */
async function go(page: Page, name: string, main = name) {
  await rail(page).getByRole("link", { name, exact: true }).click();
  await expect(lifePage(page, main)).toBeVisible();
}
/** Does `act` and waits until the server has it. A page writes a moment after the last change. */
async function saved(page: Page, act: () => Promise<unknown>) {
  await act();
  // A press of the undo's own key writes what waits (`Shell`), as before ⌘Z.
  await page.keyboard.press("Control");
  await expect(page.locator('[data-sync="synced"][data-pending="0"]')).toHaveCount(1);
}
/** The person's other device: a fresh browser with the same session. */
async function otherDevice(browser: Browser, page: Page, path: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: AUTH_ORIGIN });
  await context.addCookies(await page.context().cookies());
  const other = await context.newPage();
  await other.goto(path);
  return other;
}
const habit = (page: Page, name: string) => page.locator(".habit").getByRole("button", { name, exact: true });
/** Plants a habit on Today with the plus of the card. */
async function plant(page: Page, name: string) {
  await page.getByRole("button", { name: "Add a habit" }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill(name);
  await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await expect(habit(page, name)).toBeVisible();
}

test("a new account opens the calendar; a habit, water and the journal are kept over a reload, reach another device and come back with ⌘Z", { tag: "@smoke" }, async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await expect(calendar(page)).toBeVisible();
  await expect(rail(page).getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
  await go(page, "Today");
  await expect(page).toHaveURL(/\/app\/today$/);
  await expect(calendar(page)).toBeHidden();

  await plant(page, "Stretch a little");
  await habit(page, "Stretch a little").click();
  await expect(habit(page, "Stretch a little")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Top it up" }).click();
  await expect(page.getByRole("img", { name: "1 of 8 glasses" })).toBeVisible();
  await go(page, "Journal");
  await saved(page, () => page.getByRole("textbox", { name: "Everything else" }).fill("A slow morning"));

  const written = async (on: Page) => {
    await expect(on.getByRole("textbox", { name: "Everything else" })).toHaveValue("A slow morning");
    await go(on, "Today");
    await expect(habit(on, "Stretch a little")).toHaveAttribute("aria-pressed", "true");
    await expect(on.getByRole("img", { name: "1 of 8 glasses" })).toBeVisible();
  };
  await page.reload();
  await expect(lifePage(page, "Journal")).toBeVisible();
  await written(page);
  const other = await otherDevice(browser, page, "/app/journal");
  await written(other);

  // Now both are open: a change here shows there, and so does taking it back.
  await saved(page, () => page.getByRole("button", { name: "Top it up" }).click());
  await expect(other.getByRole("img", { name: "2 of 8 glasses" })).toBeVisible();
  await undo(page);
  for (const on of [page, other]) await expect(on.getByRole("img", { name: "1 of 8 glasses" })).toBeVisible();
  await other.context().close();
  await page.context().close();
});

test("a book with its own cover goes to another shelf, an expense and a pin are written; all of it is there after a reload and on another device", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await go(page, "Books");
  await page.getByRole("button", { name: "Add a book" }).click();
  const form = page.getByRole("dialog");
  await form.getByRole("textbox", { name: "Title" }).fill("Walden");
  // The picture is on its way as soon as it is chosen, before the book is saved.
  const sent = page.waitForResponse((r) => /\/api\/life\/photos\/[^/]+$/.test(r.url()) && r.request().method() === "PUT");
  await form.locator('input[type=file][accept^="image"]').setInputFiles({ name: "walden.jpg", mimeType: "image/jpeg", buffer: COVER });
  await expect(form.getByRole("button", { name: "Remove the picture" })).toBeVisible();
  await form.getByRole("button", { name: "Add book" }).click();
  expect((await sent).status()).toBeLessThan(300);

  const shelf = (on: Page, name: RegExp) => on.getByRole("list", { name });
  const [reading, waiting] = [/^Open/, /^Someday/];
  const book = page.getByRole("button", { name: "Walden", exact: true });
  await expect(shelf(page, waiting).getByRole("listitem")).toHaveCount(1);
  await book.dragTo(shelf(page, reading));
  await expect(shelf(page, reading).getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await go(page, "Money");
  await page.getByRole("button", { name: "Expense", exact: true }).click();
  await page.getByRole("spinbutton", { name: "Amount" }).fill("4.25");
  await page.getByRole("textbox", { name: "What was it?" }).fill("Flat white");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Flat white")).toBeVisible();
  await go(page, "Pinboard");
  await page.getByRole("button", { name: "Words" }).click();
  await page.keyboard.type("less scrolling");
  await saved(page, () => page.keyboard.press("Enter"));

  const all = async (on: Page) => {
    await expect(on.getByRole("group", { name: "Words: less scrolling" })).toBeVisible();
    await go(on, "Money");
    await expect(on.getByText("Flat white")).toBeVisible();
    await go(on, "Books");
    await expect(shelf(on, reading).getByRole("listitem")).toHaveCount(1);
    const cover = shelf(on, reading).locator("img");
    await expect.poll(() => cover.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  };
  await page.reload();
  await expect(lifePage(page, "Pinboard")).toBeVisible();
  await all(page);
  // The other device has the picture from the server.
  const other = await otherDevice(browser, page, "/app/vision");
  await all(other);
  await other.context().close();
  await page.context().close();
});

test("a book of one's own is uploaded, read, marked and found at the same place on another device", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await go(page, "Books");
  const chapter = (name: string) => `<section><title><p>${name}</p></title>${`<p>${`${name} goes on through a long and quiet evening by the sea. `.repeat(12)}</p>`.repeat(14)}</section>`;
  const file = `<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><author><first-name>Ann</first-name><last-name>Author</last-name></author><book-title>Evening</book-title><lang>en</lang></title-info></description><body>${chapter("Harbour")}${chapter("Lighthouse")}</body></FictionBook>`;
  // The bytes go to the store itself, by an address the server signs.
  const sent = page.waitForResponse((r) => r.request().method() === "PUT" && !r.url().startsWith(AUTH_ORIGIN));
  await page.locator("input[type=file][multiple]").setInputFiles({ name: "evening.fb2", mimeType: "application/octet-stream", buffer: Buffer.from(file) });
  await page.getByRole("button", { name: "Read", exact: true }).click();
  expect((await sent).status()).toBe(200);
  const reader = (on: Page) => on.getByRole("dialog", { name: "Evening" });
  const at = (on: Page) => on.locator("footer .numbers");
  await expect(reader(page)).toBeVisible();
  await expect(page).toHaveURL(/\/app\/library\/[\w-]+$/);
  await expect(at(page)).toHaveText(/^\s*1 of \d+$/);
  await page.keyboard.press("t");
  await page.getByRole("button", { name: /^Lighthouse/ }).click();
  await expect(at(page)).not.toHaveText(/^\s*1 of/);
  const place = (await at(page).innerText()).replace(/^.*?(\d+ of \d+)$/s, "$1");
  await page.keyboard.press("b");
  await saved(page, () => page.keyboard.press("Escape"));
  await expect(reader(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/app\/library$/);

  const other = await otherDevice(browser, page, "/app/library");
  await other.getByRole("button", { name: "Evening", exact: true }).click();
  await other.getByRole("button", { name: "Continue reading" }).click();
  await expect(at(other)).toHaveText(place);
  await expect(other.getByRole("button", { name: "Remove the bookmark" })).toBeVisible();
  await other.context().close();
  await page.context().close();
});

test("two accounts in two currencies: spending, a transfer, a corrected balance, one taken back, and all of it after a reload and on another device", async ({ browser }) => {
  // The stand has no exchange rates (`TP_RATES_URL=off`): the person's own counts.
  const { page } = await signedInPage(browser);
  await go(page, "Money");
  const mine = (on: Page) => on.getByRole("region", { name: "My money" });
  const form = page.getByRole("dialog");
  const addAccount = async (kind: string, currency: string, sum: string, name: string) => {
    await page.getByRole("button", { name: "Add an account" }).click();
    await form.getByRole("button", { name: kind, exact: true }).click();
    await form.getByRole("combobox", { name: "Currency" }).selectOption(currency);
    await form.getByRole("textbox", { name: "Name" }).fill(name);
    await form.getByRole("spinbutton", { name: "How much is there now?" }).fill(sum);
    await form.getByRole("button", { name: "Add an account" }).click();
    await expect(mine(page).getByRole("button", { name: new RegExp(name) })).toBeVisible();
  };
  await addAccount("Card", "USD", "1000", "Main card");
  await addAccount("Cash", "EUR", "200", "Wallet");
  await expect(mine(page)).toContainText("there is no exchange rate: Wallet");
  const account = (name: string) => mine(page).getByRole("button", { name: new RegExp(name) });
  await account("Wallet").click();
  await form.getByRole("button", { name: "Your own rate" }).click();
  const isOneEuro = await form.getByText("1 EUR =").count();
  await form.getByRole("spinbutton", { name: "Your own rate" }).fill(isOneEuro ? "1.25" : "0.8");
  await form.getByRole("button", { name: "Save" }).click();
  await page.keyboard.press("Escape");
  await expect(mine(page)).toContainText("$1,250");

  // One line says what, how much and who paid: in the form, then in the list, which begins with the first expense.
  await page.getByRole("button", { name: "Expense", exact: true }).click();
  await form.getByRole("textbox", { name: "What was it?" }).fill("lunch 30 wallet");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Lunch", exact: true })).toBeVisible();
  const line = page.getByRole("textbox", { name: "New expense" });
  await line.fill("coffee 10 wallet");
  await line.press("Enter");
  await expect(page.getByRole("button", { name: "Coffee", exact: true })).toBeVisible();
  await expect(mine(page)).toContainText("€160");

  await account("Main card").click();
  await form.getByRole("button", { name: "Transfer" }).click();
  await form.getByRole("spinbutton", { name: "How much", exact: true }).fill("100");
  await form.getByRole("button", { name: "Transfer", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(mine(page)).toContainText("€240");
  await expect(mine(page)).toContainText("$900");

  await account("Main card").click();
  await form.getByRole("button", { name: "Correct the balance" }).click();
  await form.getByRole("spinbutton", { name: "How much is there now?" }).fill("850");
  await form.getByRole("button", { name: "Save" }).click();
  await saved(page, () => page.keyboard.press("Escape"));
  await expect(mine(page)).toContainText("$850");
  await undo(page);
  await expect(mine(page)).toContainText("$900");

  // A transfer is changed from its line.
  await page.getByRole("button", { name: "Main card → Wallet", exact: true }).click();
  await form.getByRole("spinbutton", { name: "How much", exact: true }).fill("200");
  await saved(page, () => form.getByRole("button", { name: "Save" }).click());

  const all = async (on: Page) => {
    await expect(mine(on)).toContainText("$800");
    await expect(mine(on)).toContainText("€320");
    await expect(mine(on)).toContainText("$1,200");
    await expect(on.getByRole("button", { name: "Lunch", exact: true })).toBeVisible();
  };
  await page.reload();
  await all(page);
  const other = await otherDevice(browser, page, "/app/money");
  await all(other);

  // Closed here, it is gone there.
  await account("Wallet").click();
  await form.getByRole("button", { name: /^Options/ }).click();
  await saved(page, () => form.getByRole("button", { name: "Remove", exact: true }).click());
  for (const on of [page, other]) await expect(mine(on)).not.toContainText("Wallet");
  await expect(other.getByRole("button", { name: "Lunch", exact: true })).toBeVisible();
  await other.context().close();
  await page.context().close();
});

test("what is written offline shows at once and arrives when the connection is back; of two lists \"Notes\" made offline both stay and one goes on", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await go(page, "Notes");
  const other = await otherDevice(browser, page, "/app/notes");
  const card = (on: Page, title: string) => on.getByRole("article").filter({ hasText: title });
  const write = async (on: Page, title: string) => {
    await on.getByRole("button", { name: /^(Write a note|Note)$/ }).click();
    await fullEditor(on).getByRole("textbox", { name: "Task title" }).fill(title);
    await on.keyboard.press("Enter");
    await on.keyboard.press("Escape");
    await expect(card(on, title)).toBeVisible();
  };
  // The editor is loaded before the connection goes; an empty note leaves nothing behind, no list either.
  for (const on of [page, other]) {
    await on.getByRole("button", { name: "Write a note" }).click();
    await expect(fullEditor(on)).toBeVisible();
    await on.keyboard.press("Escape");
    await expect(fullEditor(on)).toHaveCount(0);
    await expect(on.locator('[data-sync="synced"][data-pending="0"]')).toHaveCount(1);
    await on.context().setOffline(true);
  }
  await write(page, "Written on a train");
  await write(other, "Written on a plane");
  await expect(page.locator("[data-sync]:not([data-pending='0'])")).toHaveCount(1);
  await expect(card(other, "Written on a train")).toHaveCount(0);
  for (const on of [page, other]) await on.context().setOffline(false);
  for (const on of [page, other]) {
    for (const title of ["Written on a train", "Written on a plane"]) await expect(card(on, title)).toBeVisible({ timeout: 30_000 });
    await expect(on.locator('[data-sync="synced"][data-pending="0"]')).toHaveCount(1);
  }
  // From now on both devices write into the same one of the two.
  await write(page, "Third");
  await write(other, "Fourth");
  await expect(card(page, "Fourth")).toBeVisible();
  const lists = page.locator(".nf").getByRole("button", { name: "Notes", exact: true });
  await expect(lists).toHaveCount(2);
  const counts: number[] = [];
  for (const i of [0, 1]) {
    await lists.nth(i).click();
    await expect(lists.nth(i)).toHaveAttribute("aria-pressed", "true");
    counts.push(await page.getByRole("article").count());
  }
  expect(counts.sort(), "the notes of each list").toEqual([1, 3]);
  await other.context().close();
  await page.context().close();
});

test("/app/ opens the page used last; hidden in the settings the menu is gone on every device, and the pages stay in ⌘K", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await go(page, "Money");
  await page.goto("/app/");
  await expect(lifePage(page, "Money")).toBeVisible();
  await expect(page).toHaveURL(/\/app\/money$/);

  // Over a page the gear at the menu's foot is the way in.
  await rail(page).getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Pages", exact: true }).click();
  await page.getByRole("switch", { name: /^Side menu/ }).click();
  await expect(rail(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Behind the settings lies the page they were opened from.
  await expect(lifePage(page, "Money")).toBeVisible();
  await expect(page.locator('[data-sync="synced"][data-pending="0"]')).toHaveCount(1);
  await page.reload();
  await expect(lifePage(page, "Money")).toBeVisible();
  await expect(rail(page)).toHaveCount(0);

  const palette = async (search: string) => {
    await blur(page);
    await page.keyboard.press(`${await modKey(page)}+k`);
    await page.getByRole("combobox", { name: "Search or run a command" }).fill(search);
    await expect(page.getByRole("option", { name: new RegExp(`^${search}`) })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
  };
  await palette("Go to journal");
  await expect(lifePage(page, "Journal")).toBeVisible();
  await palette("Go to calendar");
  await expect(calendar(page)).toBeVisible();
  // Without the menu's foot the gear is in the top bar.
  await expect(page.getByRole("banner").getByRole("button", { name: /^Settings/ })).toBeVisible();
  // The calendar was the last one: a bare start opens it again, without the menu.
  await page.goto("/app/");
  await expect(calendar(page)).toBeVisible();
  await expect(page.locator(".pp.app")).toHaveCount(0);
  await expect(rail(page)).toHaveCount(0);
  await page.context().close();
});

test("a task added on Today is in the calendar, and the other way round; ticked on one, it is ticked on both", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const today = await todayIso(page);
  await createAllDayTask(page, workspaceId, "Call Nora", today, today);
  await expect(bar(page, "Call Nora")).toBeVisible();
  await go(page, "Today");
  const task = (title: string) => page.locator(".top3").getByRole("button", { name: title, exact: true });
  await expect(task("Call Nora")).toBeVisible();
  await page.getByRole("textbox", { name: "Something that matters" }).fill("Water the plants");
  await page.keyboard.press("Enter");
  await task("Call Nora").click();
  await expect(task("Call Nora")).toHaveAttribute("aria-pressed", "true");
  // The editor is todopia's own, over the page.
  await page.getByRole("button", { name: "Options for Water the plants" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(fullEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue("Water the plants");
  await page.keyboard.press("Escape");
  await expect(fullEditor(page)).toHaveCount(0);

  await rail(page).getByRole("link", { name: "Calendar" }).click();
  await expect(bar(page, "Water the plants")).toBeVisible();
  await expect(bar(page, "Call Nora").getByRole("checkbox")).toBeChecked();
  await bar(page, "Water the plants").getByRole("checkbox").click();
  await go(page, "Today");
  await expect(task("Water the plants")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("That’s the day. Well done.")).toBeVisible();
  await page.context().close();
});

test("a task of Later dropped on the day stands at that time in the calendar, and ⌘Z brings it back", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await go(page, "Today");
  const top3 = page.locator(".top3");
  const line = page.getByRole("textbox", { name: "Something that matters" });
  for (const title of ["One", "Two", "Three", "Pick up the print"]) {
    await (title === "Pick up the print" ? page.getByRole("textbox", { name: "Add for later" }) : line).fill(title);
    await page.keyboard.press("Enter");
    if (title === "Three") await top3.getByRole("button", { name: /^Later/ }).click();
  }
  const waiting = top3.locator("[data-waiting]").filter({ hasText: "Pick up the print" });
  await expect(waiting).toBeVisible();

  const day = page.locator(".sched");
  await day.scrollIntoViewIfNeeded();
  const [from, to] = [(await waiting.boundingBox())!, (await day.boundingBox())!];
  await page.mouse.move(from.x + 80, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 90, from.y + from.height / 2 + 10, { steps: 3 });
  // The line goes from 5:30 to 24:30.
  await page.mouse.move(to.x + (to.width * (13 - 5.5)) / 19, to.y + 120, { steps: 10 });
  await expect(day.locator(".hov.on")).toBeVisible();
  await page.mouse.up();
  await expect(waiting).toHaveCount(0);

  const inCalendar = card(page, "Pick up the print");
  await rail(page).getByRole("link", { name: "Calendar" }).click();
  await expect.poll(() => inCalendar.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--start-min"))).toBe(String(13 * 60));
  await undo(page);
  await expect(inCalendar).toHaveCount(0);
  await go(page, "Today");
  await top3.getByRole("button", { name: /^Later/ }).click();
  await expect(waiting).toBeVisible();
  await page.context().close();
});

test("quick add opens with q over the calendar and puts each thing into its place", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await expect(calendar(page)).toBeVisible();
  await blur(page);
  await page.keyboard.press("q");
  await page.getByRole("textbox", { name: "What’s on your mind?" }).fill("call the bank, $4 coffee, note: that soup");
  await page.getByRole("button", { name: "Add 3 things" }).click();
  await expect(notice(page, "3 things found their place")).toBeVisible();
  await expect(bar(page, "Call the bank")).toBeVisible();
  await go(page, "Money");
  await expect(page.getByText("Coffee", { exact: true })).toBeVisible();
  await go(page, "Notes");
  await expect(page.getByRole("heading", { name: "That soup" })).toBeVisible();
  await page.context().close();
});

test("a note written on the Notes page is in the sidebar's list, is pinned and converted to a task, and ⌘Z brings it back; an empty one leaves nothing", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const notes = (on: Page) => on.getByRole("article");
  await go(page, "Notes");
  // Closed with nothing in it, it is gone, and so is the list that was made for it.
  await page.getByRole("button", { name: "Write a note" }).click();
  await expect(fullEditor(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(fullEditor(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Write a note" })).toBeVisible();

  await page.getByRole("button", { name: "Write a note" }).click();
  await fullEditor(page).getByRole("textbox", { name: "Task title" }).fill("Kyoto shortlist");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(notes(page)).toHaveCount(1);
  await expect(notes(page)).toContainText("Notes");
  await saved(page, () => page.getByRole("button", { name: "Pin Kyoto shortlist" }).click());
  await expect(page.getByRole("button", { name: "Pin Kyoto shortlist" })).toHaveAttribute("aria-pressed", "true");

  // Another device has it in the same place, pinned.
  const other = await otherDevice(browser, page, "/app/notes");
  await expect(other.getByRole("button", { name: "Pin Kyoto shortlist" })).toHaveAttribute("aria-pressed", "true");
  await other.context().close();

  // In the calendar it is a note of an ordinary list.
  await rail(page).getByRole("link", { name: "Calendar" }).click();
  await expect(listRow(page, "Notes")).toHaveCount(1);
  await expect(taskRow(page, "Kyoto shortlist").getByRole("img", { name: "Note" })).toBeVisible();

  // Converted in the editor over the page it is a task: its card goes, and comes back pinned.
  await go(page, "Notes");
  await notes(page).getByRole("button", { name: "Kyoto shortlist", exact: true }).click();
  await fullEditor(page).getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Convert to task" }).click();
  await expect(notes(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(fullEditor(page)).toHaveCount(0);
  await saved(page, () => undo(page));
  await expect(page.getByRole("button", { name: "Pin Kyoto shortlist" })).toHaveAttribute("aria-pressed", "true");

  // ⌘K over the calendar opens the page with a new one, ready to be written.
  await rail(page).getByRole("link", { name: "Calendar" }).click();
  await page.keyboard.press(`${await modKey(page)}+k`);
  await page.getByRole("combobox", { name: "Search or run a command" }).fill("New note");
  await page.keyboard.press("Enter");
  await expect(fullEditor(page).getByRole("textbox", { name: "Task title" })).toBeFocused();
  await expect(page).toHaveURL(/\/app\/notes$/);
  await page.context().close();
});

test("the top bar is the calendar's; a page has the settings at the menu's foot", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const bar = page.getByRole("banner").filter({ has: page.getByRole("button", { name: "Commands and search" }) });
  await expect(bar).toBeVisible();
  // At the start the calendar stands there at once; back from a page it arrives as a page does.
  const arrives = () => page.getByTestId("shell").locator(".frame > .body").evaluate((body) => getComputedStyle(body).animationName !== "none");
  expect(await arrives()).toBe(false);
  await page.keyboard.press("h");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Commands and search" })).toBeHidden();
  await page.getByTestId("nav-rail").getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/app\/today$/);
  await page.getByTestId("nav-rail").getByRole("link", { name: "Calendar" }).click();
  await expect(bar).toBeVisible();
  expect(await arrives()).toBe(true);
});

test("a phone has the bar: three places, the plus and the rest, and no page is wider than the screen", async ({ browser }) => {
  const { page: desktop } = await signedInPage(browser);
  const context = await browser.newContext({ baseURL: AUTH_ORIGIN, isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(calendar(page)).toBeVisible();
  const nav = page.getByTestId("nav-bar");
  await expect(rail(page)).toHaveCount(0);
  await expect(nav.getByRole("button", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  await nav.getByRole("button", { name: "Today" }).tap();
  await expect(lifePage(page, "Today")).toBeVisible();
  expect(await fits()).toBe(true);
  for (const [name, main] of [["Books", "Books"], ["Weekly check-in", "Weekly check-in"], ["Mind", "Mind"]] as const) {
    await nav.getByRole("button", { name: "More pages" }).tap();
    await page.getByRole("dialog", { name: "Pages" }).getByRole("button", { name, exact: true }).tap();
    await expect(lifePage(page, main)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await fits(), name).toBe(true);
  }
  await nav.getByRole("button", { name: "Calendar" }).tap();
  await expect(calendar(page)).toBeVisible();
  await context.close();
  await desktop.context().close();
});

test("a calendar start asks for nothing of the pages, and a start on Today mounts no calendar (ADR 0097)", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  expect(await inboxListId(page)).toBeTruthy();
  await createAllDayTask(page, workspaceId, "Standup", await todayIso(page), await todayIso(page));
  const asked: string[] = [];
  page.on("request", (r) => /\/assets\/life-/.test(r.url()) && asked.push(new URL(r.url()).pathname));
  await page.goto("/app/");
  await expect(bar(page, "Standup")).toBeVisible();
  // The parts loaded ahead come when the browser is idle: the last of them is in before this counts.
  await expect.poll(() => page.evaluate(() => performance.getEntriesByType("resource").some((r) => /\/assets\/task-editor-/.test(r.name)))).toBe(true);
  await page.waitForLoadState("networkidle");
  expect(asked).toEqual([]);

  await page.addInitScript(() => {
    const seen = ((window as unknown as { seen: string[] }).seen = []) as string[];
    new MutationObserver(() => document.querySelector('[data-surface="calendar"], [data-surface="sidebar"]') && seen.push("calendar")).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/app/today");
  await expect(lifePage(page, "Today")).toBeVisible();
  await expect(page.locator(".top3").getByRole("button", { name: "Standup", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
  // Only this page, one theme and one language.
  expect(asked.filter((path) => /life-page-.*\.js$/.test(path)).map((path) => path.replace(/-[\w-]{8}\.js$/, ""))).toEqual(["/assets/life-page-Today"]);
  expect(new Set(asked.flatMap((path) => /life-words-([a-z]{2})/.exec(path)?.[1] ?? []))).toEqual(new Set(["en"]));
  expect(asked.filter((path) => /life-look-/.test(path)).length).toBeLessThanOrEqual(1);

  // The calendar mounts on the first visit.
  await rail(page).getByRole("link", { name: "Calendar" }).click();
  await expect(bar(page, "Standup")).toBeVisible();
  await page.context().close();
});
