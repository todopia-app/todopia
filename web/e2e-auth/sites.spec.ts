import { expect, test, type Page } from "@playwright/test";
import { startBillingStack, type BillingStack } from "./billing-stack";
import { dodoPaid, FAKE_DODO_ENV, startFakeDodo, type FakeDodo } from "./fake-dodo";
import { uniqueEmail } from "./session";
import { BILLING_PORT } from "./stack";

// Two sites on one server and one build (ADR 0111), against a stack of their own: Chill Planner at `chill.localhost`,
// which browsers take for this machine, beside todopia at the stack's own address. What pay first does with a purchase is the
// server's tests' (`server/internal/billing/guest_integration_test.go`); here a person meets each site and goes from one to the
// other.

const PORT = BILLING_PORT + 20;
const TODOPIA = `http://127.0.0.1:${PORT}`;
const CHILL = `http://chill.localhost:${PORT}`;

test.describe("two sites", () => {
  test.describe.configure({ mode: "serial" });
  let stack: BillingStack;
  let dodo: FakeDodo;
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    dodo = await startFakeDodo();
    stack = await startBillingStack({
      port: PORT,
      env: { TP_CHILL_ORIGIN: CHILL, TP_CHILL_MAIL_FROM: "Chill Planner <hi@chill.test>", ...FAKE_DODO_ENV, TP_DODO_API_BASE: dodo.origin },
    });
  });
  test.afterAll(async () => {
    await stack?.stop();
    await dodo?.stop();
  });

  async function signInByCode(page: Page, email: string) {
    await page.goto(`${CHILL}/app/signin`);
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send a code" }).click();
    await page.getByLabel("Code").fill(await stack.code(email, "Your Chill Planner code"));
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.locator("[data-testid=shell]")).toBeVisible();
  }

  test("each host has its own first page, name and way in", async ({ page }) => {
    await page.goto(`${CHILL}/`);
    await expect(page).toHaveTitle(/^Chill Planner/);
    await page.goto(`${CHILL}/app/signin`);
    await expect(page).toHaveTitle("Chill Planner");
    await expect(page.getByText("We’ll email you a code. No password needed.")).toBeVisible();
    await expect(page.getByLabel("Password")).toHaveCount(0);
    await expect(page.getByText("todopia")).toHaveCount(0);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/app/manifest-chill.webmanifest");
    await page.goto(`${TODOPIA}/`);
    await expect(page).toHaveTitle(/^todopia/);
  });

  test("an account of Chill Planner opens on Today with its pages; on todopia it is the same account", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signInByCode(page, uniqueEmail("chill"));
    await expect(page.getByRole("main", { name: "Today", exact: true })).toBeVisible();
    await expect(page.getByTestId("nav-rail")).toBeVisible();
    // Another address is another browser store: signed out there.
    await page.goto(`${TODOPIA}/app/`);
    await expect(page.getByTestId("auth")).toBeVisible();
    await context.close();
  });

  test("an account of todopia has the life pages, too, until they are switched off", async ({ browser }) => {
    const a = stack.account();
    const page = await stack.open(browser, a);
    await expect(page.getByTestId("nav-rail")).toBeVisible();
    await page.goto(`${TODOPIA}/app/settings`);
    await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Pages", exact: true }).click();
    await page.getByRole("switch", { name: /^Side menu/ }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("nav-rail")).toHaveCount(0);
    await page.context().close();
  });

  test("Chill: bought on its site at Dodo and paid by the signed webhook (ADR 0113), it edits for good; a full feature has one line with the server's price", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const email = uniqueEmail("paid");
    await signInByCode(page, email);
    const bought = await context.request.post(`${CHILL}/api/billing/checkout`, { data: { product: "chill", language: "de" }, headers: { Origin: CHILL } });
    expect(await bought.json()).toMatchObject({ provider: "dodo", environment: "test", checkout_url: expect.stringMatching(/^https:\/\/test\.checkout\.dodopayments\.com\/session\/cks_/) });
    expect(stack.paddle.transactions).toHaveLength(0);
    expect(await dodoPaid(CHILL, dodo.checkouts.at(-1)!, 999, email)).toBe(200);
    // The site opens on Today, which has no bar; the account menu is in the calendar's, where a new person meets the tour.
    await page.getByTestId("nav-rail").getByRole("link", { name: "Calendar", exact: true }).click();
    // Its tour shows what Chill has (ADR 0110): Today plays in it, and nothing leads to what only the full version has.
    const tour = page.getByRole("dialog", { name: "Welcome to Chill Planner" });
    await expect(tour.getByRole("tab")).toHaveText(["Today", "Theme", "Money", "Plan"]);
    await expect(page.locator("[data-tour-frame=today].on")).toBeVisible({ timeout: 20_000 });
    await expect(tour.getByText(/todopia|Google|TickTick|Todoist/)).toHaveCount(0);
    await tour.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("menuitem", { name: "Chill", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto(`${CHILL}/app/settings`);
    await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Connected calendars", exact: true }).click();
    await expect(page.getByText("Calendars from other apps are in the full version.")).toBeVisible();
    await expect(page.getByText("It costs $39.01 more, once.")).toBeVisible();
    await context.close();
  });
});
