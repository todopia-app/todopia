import { expect, test, type Page } from "@playwright/test";

// The page of chillplanner.com (src/landing-chill/AGENTS.md) in its own build: the places (the app's themes), by pointer, by
// keyboard, by address and without motion; the live pieces of the app; nothing asked of a server.

const places = (page: Page) => page.getByRole("group", { name: "Places" });
/** A place pressed as a person presses it: its round window lies over the radio, and the label takes the press. */
const press = (page: Page, place: string) => places(page).locator(`label[data-place="${place}"]`).click();
const headline = (page: Page) => page.getByRole("heading", { level: 2, name: /^Today,/ });
/** The picture on show, by the theme in its file's name. */
const picture = (page: Page) => page.locator(".lp-view picture img");

test.beforeEach(async ({ page }) => {
  // Only buying asks the server for something, and a person's visit is counted (`/api/e`; never an automated browser's).
  page.on("request", (r) => expect(new URL(r.url()).pathname, "the page asks no server").not.toMatch(/^\/(api(?!\/billing\/buy$|\/e$)|sync)\//));
});

test("a round window takes Today to another place, and the address names it", async ({ page }) => {
  await page.goto("/chill/?utm_source=ig");
  // The way into the app remembers where the visit came from.
  await expect(page.getByRole("link", { name: "Sign in" }).first()).toHaveAttribute("href", "/app/signin?utm_source=ig");
  await press(page, "neon");
  await expect(headline(page)).toHaveText("Today, in a neon city.");
  await expect.poll(() => picture(page).evaluate((img: HTMLImageElement) => img.currentSrc)).toContain("neon-");
  // The picture that opened is gone once the app stands there, whose words the picture does not have.
  await expect(page.locator(".lp-view > .lp-world")).toHaveCount(1, { timeout: 15_000 });
  const app = page.frameLocator(".lp-still");
  await expect(app.locator("html")).toHaveAttribute("data-theme", "neon");
  await expect(app.getByRole("heading", { level: 1 })).toContainText("Aria");
  expect(new URL(page.url()).search).toBe("?utm_source=ig&theme=neon");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "neon", { timeout: 15_000 });
});

test("the picture itself goes to the next place", async ({ page }) => {
  await page.goto("/chill/?theme=light");
  await page.getByRole("button", { name: "Go to the next place" }).click();
  await expect(places(page).getByRole("radio", { name: /^Ann/ })).toBeChecked();
  await expect(headline(page)).toHaveText("Today, at a castle in the clouds.");
});

test("the arrow keys walk through the places", async ({ page }) => {
  await page.goto("/chill/?theme=ann");
  await places(page).getByRole("radio", { name: /^Ann/ }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(places(page).getByRole("radio", { name: /^Sakura/ })).toBeFocused();
  await expect(headline(page)).toHaveText("Today, under the cherry trees.");
  await page.keyboard.press("ArrowLeft");
  await expect(headline(page)).toHaveText("Today, at a castle in the clouds.");
});

test("an address opens the page in its place, the first screen too, and nothing changes it by itself", async ({ page }) => {
  await page.goto("/chill/?theme=halloween");
  await expect(headline(page)).toHaveText("Today, at a haunted manor.");
  await expect.poll(() => page.locator("[data-hero] img").evaluate((img: HTMLImageElement) => img.currentSrc)).toContain("halloween-");
  await expect(places(page).getByRole("radio", { name: /^Halloween/ })).toBeChecked();
});

test("with reduced motion a place changes at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/chill/");
  await press(page, "mint");
  await expect(headline(page)).toHaveText("Today, at the bottom of the sea.");
  expect(await page.locator(".lp-view").evaluate((view) => view.getAnimations({ subtree: true }).length)).toBe(0);
});

test("the pieces of the app are live: a habit grows, a ticket costs", async ({ page }) => {
  await page.goto("/chill/?theme=light");
  const grow = page.locator("#grow");
  await grow.scrollIntoViewIfNeeded();
  const habit = grow.getByRole("button", { name: /Message a friend/ }).first();
  await habit.click();
  await expect(grow.locator(".habit", { hasText: "Message a friend" })).toContainText("Done");

  const money = page.locator("#money");
  await money.scrollIntoViewIfNeeded();
  const left = money.getByRole("region").getByText(/^\$[\d,.]+$/).first(); // what may be spent, never a button's own price
  const before = await left.textContent();
  await money.getByRole("button", { name: /Concert ticket/ }).click();
  await expect(left).not.toHaveText(before!);
});

test("another language is one link away, stays inside the page and is remembered", async ({ page }) => {
  await page.goto("/chill/?theme=ann");
  await page.locator(".lp-languages summary").click();
  await page.getByRole("link", { name: "Deutsch" }).click();
  await expect(page).toHaveURL(/\/chill\/de\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Der Planer für alle");
  expect(await page.evaluate(() => localStorage.getItem("tp.lang"))).toBe("de");
});

test.describe("a first visit", () => {
  test.use({ locale: "de-DE" });
  // Robots stay where they are, and a test is one.
  test.beforeEach(({ page }) => page.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false })));
  test.use({ userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36 Instagram 400" });

  test("goes to the visitor's language with what its address carries, and an address that names a language stays", async ({ page }) => {
    const visits: string[] = [];
    await page.route("**/api/e", (route) => {
      visits.push((route.request().postDataJSON() as { url: string }).url);
      return route.fulfill({ status: 204 });
    });
    await page.goto("/chill/?utm_source=ig&theme=neon");
    await expect(page).toHaveURL(/\/chill\/de\/?\?utm_source=ig&theme=neon$/);
    await expect(page.getByRole("heading", { level: 2, name: /^Heute/ })).toHaveText("Heute in der Neonstadt.");
    // Counted once, where the visitor ended up, with the tag of the post that brought them.
    expect(visits).toEqual(["/de?utm_source=ig"]);
    await page.goto("/chill/fr/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Pour toi");
  });

  test("English, once it is chosen, stays English", async ({ page }) => {
    await page.goto("/chill/de/");
    await page.locator(".lp-languages summary").click();
    await page.getByRole("link", { name: "English" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("A planner for people");
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("A planner for people");
  });
});

test("the page stays in its language where the browser's is another, its live pieces too", async ({ page }) => {
  await page.goto("/chill/ja/");
  await page.locator("#grow").scrollIntoViewIfNeeded();
  await expect(page.locator("#grow [data-here]")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.locator("#grow").getByRole("heading", { level: 1 })).toContainText("アリア");
  await expect(page.locator("#price-title")).toHaveCSS("font-family", /Kaisei/);
});

const frame = (page: Page) => page.locator(".lp-screen iframe");

test("the first screen plays a day in the app itself, and rests out of view", async ({ page }) => {
  await page.goto("/chill/?theme=mint");
  await expect(frame(page)).toHaveClass("on", { timeout: 20_000 });
  const app = page.frameLocator(".lp-screen iframe");
  await expect(app.locator("html")).toHaveAttribute("data-theme", "mint");
  await expect(app.getByRole("button", { name: "Happy" })).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
  // Its presses are the app's own: none of them is the page's.
  expect(new URL(page.url()).hash).toBe("");
  await page.locator("#price").scrollIntoViewIfNeeded();
  await expect(frame(page)).toHaveCount(0);
});

test("a press takes the app, and Esc hands it back", async ({ page }) => {
  await page.goto("/chill/");
  await page.getByRole("button", { name: "Try it yourself" }).click();
  // At once, while the app is still loading: it is the visitor's from the first moment.
  const app = page.frameLocator(".lp-screen iframe");
  const lovely = app.getByRole("button", { name: "Lovely" });
  await expect(frame(page)).toHaveClass("on", { timeout: 20_000 });
  // Pressed once it stands still: on a moving target Playwright scrolls the page about until the device is out of view, and there the app goes.
  let was: string | undefined;
  await expect
    .poll(async () => {
      const before = was;
      was = JSON.stringify(await lovely.boundingBox());
      return was === before;
    })
    .toBe(true);
  await lovely.click();
  await expect(lovely).toHaveAttribute("aria-pressed", "true");
  await expect(app.locator(".scene-cursor")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".lp-device")).not.toHaveClass(/taken/);
});

test("with reduced motion or saved data the first screen stays a picture", async ({ page }) => {
  const frames: string[] = [];
  page.on("request", (r) => r.url().includes("/chill/day/") && frames.push(r.url()));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/chill/");
  await page.waitForLoadState("networkidle");
  // Not on the page itself, which would begin to play at once.
  await page.goto("about:blank");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "connection", { get: () => ({ saveData: true }) }));
  await page.goto("/chill/");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-hero][data-shown]")).toBeVisible();
  expect(frames).toEqual([]);
});

test("with reduced motion another place than the first is the app standing still: its picture has no words", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/chill/?theme=mint");
  await expect(frame(page)).toHaveClass("on", { timeout: 20_000 });
  const app = page.frameLocator(".lp-screen iframe");
  await expect(app.getByRole("heading", { level: 1 })).toContainText("Aria");
  await expect(app.locator(".scene-cursor")).toHaveCount(0);
});

test("something of one's own goes into the week once it is seen", async ({ page }) => {
  await page.goto("/chill/");
  await page.locator(".lp-week").scrollIntoViewIfNeeded();
  await expect(page.locator(".lp-week")).toHaveAttribute("data-seen", "");
  await expect(page.locator(".lp-own-card")).toHaveCSS("opacity", "1");
  await expect(page.locator(".lp-own-chip")).toHaveCSS("opacity", "0");
});

/** What stands in for the seller's form (Dodo Payments'): a page of theirs in a frame, which reports as theirs does; each button ends in what it says. */
const TILL = `<input aria-label="Card number" /><button>refused</button><button>paid</button><script>
  const say = (event_type, data = {}) => parent.postMessage({ event_type, data: { message: data } }, "*");
  onclick = ({ target }) => target.textContent && say("checkout.status", { status: target.textContent === "paid" ? "succeeded" : "failed" });
  say("checkout.form_ready");
  // Its room, as the script of theirs in our page hears of it.
  parent.postMessage({ kind: "[dodo-iframe-resize]", type: "size", height: 620 }, "*");</script>`;
/** Opens the purchase by the first golden button; the server answers with `status`. */
async function buying(page: Page, status: number) {
  await page.route(/^https:\/\/[a-z.]*dodopayments\.com\//, (r) => r.fulfill(r.request().url().endsWith(".js") ? { contentType: "text/javascript", body: "" } : { contentType: "text/html", body: TILL }));
  await page.route("**/api/billing/buy", (r) => r.fulfill(status === 200 ? { json: { provider: "dodo", checkout_url: "https://test.checkout.dodopayments.com/session/cks_123456789012345678901", environment: "test" } } : { status, json: { error: { code: "x" } } }));
  await page.goto("/chill/");
  await page.locator("#hero").getByRole("link", { name: "Get it for $9.99" }).click();
  const sheet = page.getByRole("dialog", { name: "Your calm little corner." });
  await expect(sheet).toContainText("Sold by Dodo Payments.");
  await sheet.getByRole("button", { name: "Continue to secure payment" }).click();
  return sheet;
}

test("buying: the offer, the seller's form in the same window, and the sign-in once it is paid", async ({ page }) => {
  const sheet = await buying(page, 200);
  await sheet.frameLocator("iframe").first().getByRole("button", { name: "paid" }).click();
  await expect(page).toHaveURL(/\/app\/signin$/);
});

test("a refused card is said above the form, which the form itself does not, and again for the next one", async ({ page }) => {
  const sheet = await buying(page, 200);
  const form = sheet.frameLocator("iframe").first();
  await expect(sheet.getByRole("alert")).toHaveCount(0);
  await form.getByRole("button", { name: "refused" }).click();
  await expect(sheet.getByRole("alert")).toContainText("nothing was charged");
  await expect(sheet.getByRole("alert")).toBeInViewport();
  // It goes once they are back in the form, and the form stays where it is.
  const top = async () => (await sheet.locator("iframe").first().boundingBox())!.y;
  const before = await top();
  await form.getByRole("textbox", { name: "Card number" }).click();
  await expect(sheet.getByRole("alert")).toHaveCSS("opacity", "0");
  expect(await top()).toBe(before);
  await form.getByRole("button", { name: "refused" }).click();
  await expect(sheet.getByRole("alert")).toHaveCSS("opacity", "1");
  await form.getByRole("button", { name: "paid" }).click();
  await expect(page).toHaveURL(/\/app\/signin$/);
});

test("buying where no checkout opens says so and can be tried again", async ({ page }) => {
  const sheet = await buying(page, 503);
  await expect(sheet.getByRole("alert")).toContainText("You haven’t paid anything.");
  await expect(sheet.getByRole("button", { name: "Try again" })).toBeEnabled();
  // A phone's Back closes the window, not the page.
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator("#hero").getByRole("link", { name: "Get it for $9.99" })).toBeFocused();
});

test("buying what one has already leads to the planner", async ({ page }) => {
  const sheet = await buying(page, 409);
  await expect(sheet.getByRole("alert")).toContainText("You already have it.");
  await expect(sheet.getByRole("link", { name: "Open my planner" })).toHaveAttribute("href", "/app/");
});
