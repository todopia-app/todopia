import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { downloadsOf, fakeLog, fixturePhotos, routeUnsplashImages, type ImageRoutes } from "./fake-unsplash";
import {
  blur,
  calendar,
  card,
  bar,
  createAllDayTask,
  createTasksIn,
  createTimedTasks,
  compactEditor,
  focusCard,
  modKey,
  openListMenu,
  signedInPage,
  showScheduledTasks,
  taskRow,
  todayIso,
  undo,
  frame,
} from "./session";
import { AUTH_ORIGIN, FAKE_UNSPLASH_KEY } from "./stack";

// Task covers through the real app, the real Go server (its Unsplash proxy) and a fake Unsplash (task cover spec
// §11.1, B9, R9): ⌘K "Set cover…" on a selected task opens the picker beside the editor, a search ("sea") and a
// choice put the photo on the card and the header bar (never on a sidebar row), and fire one download trigger; undo and
// redo, "Remove cover" from the task's menu, Reposition by keys (one undo step, kept across a reload), a second
// device that receives the cover, the stored colour offline, and the picker's "not set up" line. A list's cover (list covers
// spec): set from the list's menu, it shows on its task's card; "Remove cover" and "Use list cover" on the task. No test reaches
// api.unsplash.com or images.unsplash.com: the Go server calls the fake (`TP_UNSPLASH_API_BASE`, key `test-key`,
// set by `global-setup.ts`) and every browser request that is not for this machine is answered from the fixture
// JPEGs or aborted and recorded (`routeUnsplashImages`); each test ends by asserting nothing was aborted.
// The file also runs in WebKit (`auth-webkit`). The two projects run at the same time against one fake, so each
// takes its own two photos: the download triggers are counted per photo id, as a delta.

test.describe.configure({ mode: "default" });

const photos = fixturePhotos();
const photoOf = (n: number) => photos.find((p) => p.n === n)!;

/** The two photos a project uses, by fixture number: Chromium 1 and 2, WebKit 5 and 6 (all four match the query "sea"). */
const mine = (browserName: string) => (browserName === "webkit" ? ([photoOf(5), photoOf(6)] as const) : ([photoOf(1), photoOf(2)] as const));

/** The card / bar rendition of a fixture photo, as `coverStyle` builds it (the raw URL's `ixid` kept). */
const rendition = (n: number, ixid = "test") => `https://images.unsplash.com/fixture-${n}?ixid=${ixid}&w=480&q=60&auto=format`;

/** `#rrggbb` as the browser reports a computed colour. */
const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

async function signedIn(browser: Browser) {
  const signed = await signedInPage(browser);
  const routes = await routeUnsplashImages(signed.page.context());
  return { ...signed, routes };
}

/** What the browser paints on an element (or its `::before`): its computed background. */
const paint = (el: Locator, pseudo?: "::before") =>
  el.evaluate(
    (e, pseudo) => {
      const s = getComputedStyle(e, pseudo);
      return { image: s.backgroundImage, color: s.backgroundColor, x: (e as HTMLElement).style.getPropertyValue("--cover-x"), y: (e as HTMLElement).style.getPropertyValue("--cover-y") };
    },
    pseudo,
  );

const palette = (page: Page) => page.locator('[data-overlay="palette"]');

/** ⌘K, "cover", the row "Set cover…" / "Change cover…". */
async function paletteCover(page: Page): Promise<void> {
  await page.keyboard.press(`${await modKey(page)}+k`);
  await expect(palette(page)).toBeVisible();
  await page.getByRole("combobox", { name: "Search or run a command" }).fill("cover");
  await palette(page).getByRole("option", { name: /^(Set|Change) cover/ }).click();
  await expect(palette(page)).toHaveCount(0);
}

const picker = (page: Page) => page.getByRole("dialog", { name: "Cover photo" });

/** In the open picker: searches "sea", waits for its five photos and chooses the one by `author`. */
async function chooseFromSearch(page: Page, author: string): Promise<void> {
  await expect(picker(page)).toBeVisible();
  const field = picker(page).getByRole("searchbox", { name: "Search photos" });
  await expect(field).toBeFocused();
  await field.fill("sea");
  await field.press("Enter");
  await expect(picker(page).getByRole("listitem")).toHaveCount(5); // the five fixture photos that mention the sea
  await picker(page).getByRole("button", { name: new RegExp(`^Photo by ${author}`) }).click();
}

const triggers = async (photoId: string) => (await downloadsOf(photoId)).length;

/** The task's row in the sidebar, as the box that paints the photo. */
const rowBox = (page: Page, title: string) => taskRow(page, title).locator(".row");

/** Selects the sidebar row of `title` by a press on its left padding (opens nothing), then ⌘K → "Set cover…". */
async function selectRowAndPick(page: Page, title: string): Promise<void> {
  await blur(page);
  await taskRow(page, title).click({ position: { x: 3, y: 8 } });
  await paletteCover(page);
}

const noStray = (routes: ImageRoutes) => expect(routes.stray, "no request left for a host other than this machine and the fixture images").toEqual([]);

test("⌘K Set cover… on a card: the search goes through the proxy, the choice paints the card and not its row, one download trigger", async ({ browser, browserName }) => {
  const [a] = mine(browserName);
  const { page, workspaceId, routes } = await signedIn(browser);
  const date = await todayIso(page);
  await createTimedTasks(page, workspaceId, [{ date, minute: 10 * 60, dur: 60 }], "Covered");
  const title = `Covered ${date} #1`;
  await showScheduledTasks(page); // a scheduled task is listed in the sidebar only then
  await expect(card(page, title)).toHaveCount(1);
  await expect(taskRow(page, title)).toHaveCount(1);
  expect((await paint(card(page, title))).image).toBe("none");

  const before = await triggers(a.id);
  await focusCard(page, title); // selects it
  await paletteCover(page);
  // The picker opens beside the compact editor of the task, the search focused and holding the title; the fixtures
  // have no photo for it, so the editorial grid (all six) shows under the line saying so.
  await expect(compactEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue(title);
  await expect(picker(page).getByRole("searchbox", { name: "Search photos" })).toHaveValue(title);
  await expect(picker(page).getByText(/^Nothing found for/)).toBeVisible();
  await expect(picker(page).getByRole("listitem")).toHaveCount(6);
  await chooseFromSearch(page, a.authorName);

  // The card paints the 480 px rendition, the stored colour under it, at the focal point.
  const url = rendition(a.n);
  await expect.poll(async () => (await paint(card(page, title))).image).toContain(url);
  const painted = await paint(card(page, title));
  expect(painted.color).toBe(rgb(a.color));
  expect([painted.x, painted.y]).toEqual(["50%", "50%"]);
  expect((await paint(rowBox(page, title), "::before")).image).toBe("none"); // a list is for scanning: its rows stay plain
  await expect(card(page, title)).toHaveClass(/cover/);
  // The editor's strip shows it with the credit (a 1080 px rendition).
  const strip = compactEditor(page).getByRole("img", { name: `Cover photo by ${a.authorName}` });
  await expect(strip).toBeVisible();
  expect((await paint(strip)).image).toContain(`https://images.unsplash.com/fixture-${a.n}?ixid=test&w=1080&q=60&auto=format`);
  const credit = compactEditor(page).locator(".controls .credit a"); // the strip's credit (the picker's tiles have their own): the author's and Unsplash's own, both with the UTM parameters
  await expect(credit).toHaveText([a.authorName, "Unsplash"]);
  for (const link of await credit.all()) await expect(link).toHaveAttribute("href", /utm_source=todopia&utm_medium=referral/);

  // The proxy called the fake with the key, and the choice fired exactly one download trigger (query kept).
  await expect.poll(() => triggers(a.id)).toBe(before + 1);
  const log = await fakeLog();
  expect(log.some((r) => r.path === "/search/photos" && r.query.query === "sea" && r.query.orientation === "landscape" && r.query.content_filter === "high" && r.authorization === `Client-ID ${FAKE_UNSPLASH_KEY}`)).toBe(true);
  expect((await downloadsOf(a.id)).at(-1)?.query.ixid).toBe("test");
  expect(routes.served).toContain(url);
  expect(routes.served.filter((u) => !u.startsWith("https://images.unsplash.com/fixture-"))).toEqual([]);

  // Choosing the same photo again is no new trigger (the command was a no-op): the page asks the server for none.
  const asked: string[] = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  await picker(page).getByRole("button", { name: new RegExp(`^Photo by ${a.authorName}`) }).click();
  await frame(page);
  expect(asked).not.toContain("/api/covers/unsplash/use");
  expect(await triggers(a.id)).toBe(before + 1);

  noStray(routes);
  await page.context().close();
});

test("a header bar (an all-day task) paints its cover too, and a second photo replaces the first", async ({ browser, browserName }) => {
  const [a, b] = mine(browserName);
  const { page, workspaceId, routes } = await signedIn(browser);
  const date = await todayIso(page);
  await createAllDayTask(page, workspaceId, "Offsite", date);
  await expect(bar(page, "Offsite")).toHaveCount(1);
  await focusCard(page, "Offsite");
  await paletteCover(page);
  await chooseFromSearch(page, a.authorName);
  await expect.poll(async () => (await paint(bar(page, "Offsite"))).image).toContain(rendition(a.n));
  expect((await paint(bar(page, "Offsite"))).color).toBe(rgb(a.color));
  await expect(bar(page, "Offsite")).toHaveClass(/cover/);

  // "Change cover…": the picker marks the current photo; another choice replaces it whole.
  await expect(picker(page).getByRole("button", { name: new RegExp(`^Photo by ${a.authorName}`) })).toHaveAttribute("aria-pressed", "true");
  await picker(page).getByRole("button", { name: new RegExp(`^Photo by ${b.authorName}`) }).click();
  await expect.poll(async () => (await paint(bar(page, "Offsite"))).image).toContain(rendition(b.n));
  expect((await paint(bar(page, "Offsite"))).color).toBe(rgb(b.color));
  await expect(calendar(page).locator(".cover")).toHaveCount(1);

  noStray(routes);
  await page.context().close();
});

test("undo and redo of a cover; Remove cover from the task's menu, and its undo", async ({ browser, browserName }) => {
  const [a] = mine(browserName);
  const { page, workspaceId, routes } = await signedIn(browser);
  await createAllDayTask(page, workspaceId, "Plain", await todayIso(page));
  await expect(bar(page, "Plain")).toHaveCount(1);
  expect((await paint(bar(page, "Plain"))).image).toBe("none");
  await focusCard(page, "Plain");
  await paletteCover(page);
  await chooseFromSearch(page, a.authorName);
  await expect.poll(async () => (await paint(bar(page, "Plain"))).image).toContain(rendition(a.n));

  await page.keyboard.press("Escape"); // the picker only
  await expect(picker(page)).toHaveCount(0);
  await page.keyboard.press("Escape"); // then the editor
  await expect(compactEditor(page)).toHaveCount(0);

  // One ⌘Z removes the cover, one ⇧⌘Z puts it back.
  await undo(page);
  await expect(bar(page, "Plain")).not.toHaveClass(/cover/);
  await blur(page);
  await page.keyboard.press(`${await modKey(page)}+Shift+z`);
  await expect(bar(page, "Plain")).toHaveClass(/cover/);
  expect((await paint(bar(page, "Plain"))).image).toContain(rendition(a.n));

  // The bar's context menu: Remove cover (the item exists only for a covered task), then ⌘Z.
  await bar(page, "Plain").locator(".open").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove cover", exact: true }).click();
  await expect(bar(page, "Plain")).not.toHaveClass(/cover/);
  await bar(page, "Plain").locator(".open").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Remove cover", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await undo(page);
  await expect(bar(page, "Plain")).toHaveClass(/cover/);

  noStray(routes);
  await page.context().close();
});

test("Reposition by keys moves the focal point (arrows 5 %, shift 1 %, Enter commits as one undo step); a reload keeps it", async ({ browser, browserName }) => {
  const [a] = mine(browserName);
  const { page, workspaceId, routes } = await signedIn(browser);
  await createAllDayTask(page, workspaceId, "Plain", await todayIso(page));
  await expect(bar(page, "Plain")).toHaveCount(1);
  await focusCard(page, "Plain");
  await paletteCover(page);
  await chooseFromSearch(page, a.authorName);
  await expect.poll(async () => (await paint(bar(page, "Plain"))).image).toContain(rendition(a.n));
  await page.keyboard.press("Escape"); // the picker

  const editor = compactEditor(page);
  // "Change" and "Reposition" show on hover of the strip (its controls sit over it): the click hovers them.
  await editor.getByRole("button", { name: "Reposition", exact: true }).click();
  const surface = editor.getByRole("button", { name: /^Reposition the cover/ });
  await expect(surface).toBeFocused();
  for (const key of ["ArrowRight", "ArrowRight", "ArrowDown", "Shift+ArrowLeft"]) await page.keyboard.press(key);
  // Nothing is stored until Enter.
  expect(await paint(bar(page, "Plain"))).toMatchObject({ x: "50%", y: "50%" });
  await page.keyboard.press("Enter");
  await expect.poll(() => paint(bar(page, "Plain"))).toMatchObject({ x: "59%", y: "55%" });
  await expect(surface).toHaveCount(0);

  // The whole session is one undo step: ⌘Z brings the point back, the cover stays; ⇧⌘Z repeats it.
  await page.keyboard.press("Escape"); // the editor
  await expect(editor).toHaveCount(0);
  await undo(page);
  await expect.poll(() => paint(bar(page, "Plain"))).toMatchObject({ x: "50%", y: "50%" });
  await expect(bar(page, "Plain")).toHaveClass(/cover/);
  await blur(page);
  await page.keyboard.press(`${await modKey(page)}+Shift+z`);
  await expect.poll(() => paint(bar(page, "Plain"))).toMatchObject({ x: "59%", y: "55%" });

  // It is in the store and on the server: a reload keeps the focal point.
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  await page.reload();
  await expect(bar(page, "Plain")).toHaveClass(/cover/);
  await expect.poll(() => paint(bar(page, "Plain"))).toMatchObject({ x: "59%", y: "55%" });
  expect((await paint(bar(page, "Plain"))).image).toContain(rendition(a.n));

  noStray(routes);
  await page.context().close();
});

test("a second device of the same user receives the cover, and its removal", async ({ browser, browserName }) => {
  const [a] = mine(browserName);
  const { page, workspaceId, routes } = await signedIn(browser);
  await createAllDayTask(page, workspaceId, "Plain", await todayIso(page));
  await expect(bar(page, "Plain")).toHaveCount(1);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();

  const other = await browser.newContext({ baseURL: AUTH_ORIGIN });
  await other.addCookies(await page.context().cookies());
  const otherRoutes = await routeUnsplashImages(other);
  const second = await other.newPage();
  await second.goto("/app/");
  await expect(bar(second, "Plain")).toHaveCount(1);
  await expect(bar(second, "Plain")).not.toHaveClass(/cover/);

  await focusCard(page, "Plain");
  await paletteCover(page);
  await chooseFromSearch(page, a.authorName);
  await expect.poll(async () => (await paint(bar(second, "Plain"))).image).toContain(rendition(a.n));
  expect(await paint(bar(second, "Plain"))).toMatchObject({ x: "50%", y: "50%", color: expect.anything() });

  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await bar(page, "Plain").locator(".open").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove cover", exact: true }).click();
  await expect(bar(second, "Plain")).not.toHaveClass(/cover/);

  noStray(routes);
  noStray(otherRoutes);
  await other.close();
  await page.context().close();
});

test("offline, with the photo not loading, the card paints the stored colour", async ({ browser, browserName }) => {
  const [a] = mine(browserName);
  const { page, workspaceId, routes } = await signedIn(browser);
  routes.offline = true; // every image request fails like a lost connection
  const date = await todayIso(page);
  await createTimedTasks(page, workspaceId, [{ date, minute: 11 * 60, dur: 60 }], "Offline");
  const title = `Offline ${date} #1`;
  await expect(card(page, title)).toHaveCount(1);
  await focusCard(page, title);
  await paletteCover(page);
  await chooseFromSearch(page, a.authorName);

  await expect(card(page, title)).toHaveClass(/cover/);
  const painted = await paint(card(page, title));
  expect(painted.image).toContain(rendition(a.n)); // the photo layer is there ...
  expect(painted.color).toBe(rgb(a.color)); // ... and the colour under it paints while it cannot load
  await expect.poll(() => routes.served.some((u) => u.startsWith(`https://images.unsplash.com/fixture-${a.n}?ixid=test&w=480`))).toBe(true);
  const decoded = await page.evaluate(
    (src) =>
      new Promise<boolean>((done) => {
        const img = new Image();
        img.onload = () => done(true);
        img.onerror = () => done(false);
        img.src = src;
      }),
    rendition(a.n),
  );
  expect(decoded).toBe(false); // the aborted image really failed in this page

  noStray(routes);
  await page.context().close();
});

test("when the proxy is not set up, the picker says so", async ({ browser }) => {
  const { page, routes } = await signedIn(browser);
  // The real answer of a server without a key (spec B8); the harness' server has one, so it is answered here.
  await page.route("**/api/covers/unsplash/search*", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "not_configured" }) }));
  await createTasksIn(page, "Inbox", ["Plain"]);
  await selectRowAndPick(page, "Plain");
  await expect(picker(page).getByRole("alert")).toHaveText("Photo search is not set up");
  await expect(picker(page).getByRole("listitem")).toHaveCount(0);
  noStray(routes);
  await page.context().close();
});

test("a list cover shows on its tasks' cards: Remove cover hides it on one task, Use list cover brings it back", async ({ browser, browserName }) => {
  const [a] = mine(browserName);
  const { page, workspaceId, routes } = await signedIn(browser);
  const date = await todayIso(page);
  await createTimedTasks(page, workspaceId, [{ date, minute: 9 * 60, dur: 60 }], "Listed"); // a task of the Inbox
  const title = `Listed ${date} #1`;
  await expect(card(page, title)).toHaveCount(1);
  await expect(card(page, title)).not.toHaveClass(/cover/);

  // The list's menu: "Set cover…" opens the picker; a choice covers the list, and its task's card shows it.
  await openListMenu(page, "Inbox");
  await page.getByRole("menuitem", { name: "Set cover…", exact: true }).click();
  await chooseFromSearch(page, a.authorName);
  await expect(card(page, title)).toHaveClass(/cover/);
  await expect.poll(async () => (await paint(card(page, title))).image).toContain(rendition(a.n));
  expect((await paint(card(page, title))).color).toBe(rgb(a.color));
  await page.keyboard.press("Escape"); // the picker
  await expect(picker(page)).toHaveCount(0);

  // The card's task menu: "Remove cover" hides the list's cover on this task only (a NONE cover); the card is plain.
  const menuOfCard = async () => {
    await card(page, title).locator(".open").click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
  };
  await menuOfCard();
  await expect(page.getByRole("menuitem", { name: "Use list cover", exact: true })).toHaveCount(0); // the task has no cover of its own yet
  await page.getByRole("menuitem", { name: "Remove cover", exact: true }).click();
  await expect(card(page, title)).not.toHaveClass(/cover/);
  expect((await paint(card(page, title))).image).toBe("none");

  // "Use list cover" clears the task's own cover: the list's shows again.
  await menuOfCard();
  await page.getByRole("menuitem", { name: "Use list cover", exact: true }).click();
  await expect(card(page, title)).toHaveClass(/cover/);
  await expect.poll(async () => (await paint(card(page, title))).image).toContain(rendition(a.n));

  // It is on the server: a reload keeps the list's cover on the card.
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  await page.reload();
  await expect(card(page, title)).toHaveClass(/cover/);
  await expect.poll(async () => (await paint(card(page, title))).image).toContain(rendition(a.n));

  noStray(routes);
  await page.context().close();
});
