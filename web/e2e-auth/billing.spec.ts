import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startBillingStack, type BillingStack } from "./billing-stack";
import { paddleWebhook, routePaddleJs, transactionCompleted } from "./fake-paddle";
import { accountMenu, newTaskField, openEditor, openNewTask, signedInPage, uniqueEmail } from "./session";
import { BILLING_ORIGIN } from "./stack";

// Billing on the web (billing spec §5.4, §5.5; billing plan Task 11): the trial chip, the read-only expired account
// with its banner and export, the paywall at `c`, a checkout through (fake) Paddle unlocked by a signed webhook without
// a reload, the landing's plan surviving sign-up, and nothing of it with billing off. The billing-on tests run against
// their own stack (`billing-stack.ts`: a second server with billing on and a fake Paddle); the billing-off test against
// the shared one.

const DAY = 86_400_000;
const PASSWORD = "correct horse battery";

/** The account's Paddle.js calls (the stub's record, `fake-paddle.ts`). */
const paddleCalls = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __paddle?: { opened: { transactionId: string; customer?: { email: string }; settings?: { displayMode?: string } }[]; env: string | null; token: string | null; inlineTarget: boolean | null } })
        .__paddle ?? null,
  );

/** Adds a task through the sidebar's draft and waits until the server has it. */
async function addTask(page: Page, title: string) {
  const field = await openNewTask(page);
  await field.fill(title);
  await field.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.locator("span.sync")).toHaveAttribute("data-pending", "0");
}

test.describe("billing on", () => {
  test.describe.configure({ mode: "serial" });
  let stack: BillingStack;

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    stack = await startBillingStack();
  });
  test.afterAll(async () => {
    await stack?.stop();
  });

  test("trial chip shows days left", async ({ browser }) => {
    const a = stack.account();
    stack.setAccess(a.email, new Date(Date.now() + 9 * DAY - 3_600_000));
    const page = await stack.open(browser, a);
    const chip = page.getByRole("button", { name: "Keep Pro · 9d" });
    await expect(chip).toBeVisible();
    // The chip opens the paywall, its prices the server's offer (the ladder's first tier).
    await chip.click();
    await expect(page.getByRole("heading", { name: "Keep todopia" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Get Lifetime — $49" })).toBeVisible();
    await page.context().close();
  });

  // 2026-12-23: the chip made the bar 60–80 px wider than a phone, and the whole page with it: on Android the tour's Next, the
  // prices and the checkout ran off the screen.
  test("on a phone a trial's bar, tour and plans fit the screen", async ({ browser }) => {
    const a = stack.account();
    stack.setAccess(a.email, new Date(Date.now() + 14 * DAY - 3_600_000)); // two digits: the widest chip
    const desktop = await stack.open(browser, a);
    const context = await browser.newContext({ baseURL: BILLING_ORIGIN, isMobile: true, hasTouch: true, viewport: { width: 375, height: 667 } });
    await context.addCookies(await desktop.context().cookies());
    const page = await context.newPage();
    for (const width of [360, 375, 430]) {
      await page.setViewportSize({ width, height: 667 });
      await page.goto("/app/");
      const chip = page.getByRole("button", { name: "Keep Pro · 14d" });
      await expect(chip).toBeVisible();
      const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= screen.width && window.innerWidth <= screen.width);
      expect(await page.evaluate(() => screen.width)).toBe(width);
      expect(await fits(), `the page at ${width} px`).toBe(true);
      const menu = (await page.getByRole("button", { name: "Account menu" }).boundingBox())!;
      expect(menu.x + menu.width).toBeLessThanOrEqual(width);
      const view = (await page.getByRole("button", { name: /^Calendar view/ }).boundingBox())!;
      expect((await chip.boundingBox())!.x, `the chip clear of the calendar's controls at ${width} px`).toBeGreaterThanOrEqual(view.x + view.width);
      await chip.tap();
      const buy = page.getByRole("button", { name: "Get Lifetime — $49" });
      await expect(buy).toBeVisible();
      const box = (await buy.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(await fits(), `the plans at ${width} px`).toBe(true);
    }
    await context.close();
    await desktop.context().close();
  });

  test("expired account reads, opens a task read-only, exports JSON", async ({ browser }) => {
    const a = stack.account();
    // The trial ends a few seconds from now, while the tab is open: the access signal's timer pauses editing at that
    // second, no reload (the worker's write reaches no open device: it has no hub).
    stack.setAccess(a.email, new Date(Date.now() + 12_000));
    const page = await stack.open(browser, a);
    await addTask(page, "Renew the passport");
    const banner = page.getByRole("region", { name: "Plan" });
    await expect(banner.getByText("Your trial has ended. Your data is safe — everything stays readable and exportable. Choose a plan to keep editing.")).toBeVisible({ timeout: 20_000 });
    // Reads: the task opens, read-only.
    const editor = await openEditor(page, "Renew the passport");
    await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveAttribute("readonly");
    await page.keyboard.press("Escape");
    // Exports: the file holds the task.
    const download = page.waitForEvent("download");
    await banner.getByRole("button", { name: "Export" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^todopia-export-\d{4}-\d{2}-\d{2}\.json$/);
    const data = JSON.parse(readFileSync((await file.path())!, "utf8")) as { schema: number; tasks: { title?: string }[] };
    expect(data.schema).toBe(1);
    expect(data.tasks.map((t) => t.title)).toContain("Renew the passport");
    await page.context().close();
  });

  test("c on expired opens the paywall", async ({ browser }) => {
    const a = stack.account();
    stack.setAccess(a.email, new Date(Date.now() - 60_000));
    const page = await stack.open(browser, a);
    await expect(page.getByRole("region", { name: "Plan" })).toBeVisible();
    await page.keyboard.press("c");
    await expect(page.getByRole("heading", { name: "Keep todopia" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Export my data" })).toBeVisible();
    await expect(newTaskField(page)).toHaveCount(0);
    await page.context().close();
  });

  test("a paywall whose bar cannot load says so, and opens once it can", async ({ browser }) => {
    const a = stack.account();
    stack.setAccess(a.email, new Date(Date.now() - 60_000));
    // The bar's chunk (chip, banner, the paywall's host) cannot load: offline before it was fetched.
    const bar = /\/assets\/billing-bar-[^/]+\.(?:js|css)$/;
    const page = await stack.open(browser, a, (context) => context.route(bar, (route) => route.abort()));
    await page.keyboard.press("c");
    await expect(page.getByText("Couldn't open the plans. Check your connection and try again.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Keep todopia" })).toHaveCount(0);
    // The overlay was reset: back online, the next `c` opens the paywall.
    await page.context().unroute(bar);
    await page.keyboard.press("c");
    await expect(page.getByRole("heading", { name: "Keep todopia" })).toBeVisible();
    await page.context().close();
  });

  test("checkout then webhook unlocks", async ({ browser }) => {
    const a = stack.account();
    stack.setAccess(a.email, new Date(Date.now() - 60_000));
    const page = await stack.open(browser, a);
    const banner = page.getByRole("region", { name: "Plan" });
    await banner.getByRole("button", { name: "Choose a plan" }).click();
    const before = stack.paddle.transactions.length;
    // A double click starts one checkout.
    await page.getByRole("button", { name: /^Get Lifetime — \$\d+$/ }).dblclick();
    // The server's transaction opens inline in our checkout dialog, the account's address prefilled.
    await expect.poll(async () => (await paddleCalls(page))?.opened.length).toBe(1);
    const calls = (await paddleCalls(page))!;
    const txn = stack.paddle.transactions.at(-1)!;
    expect(stack.paddle.transactions.length).toBe(before + 1);
    expect(txn.body.custom_data).toEqual({ user_id: a.userId, product: "lifetime" });
    expect(calls.opened[0]).toMatchObject({ transactionId: txn.id, customer: { email: a.email }, settings: { displayMode: "inline" } });
    expect(calls.env).toBe("sandbox");
    expect(calls.inlineTarget).toBe(true);
    const checkout = page.getByRole("dialog", { name: "Checkout" });
    await expect(checkout.locator("iframe.paddle-frame-inline")).toHaveCount(1);
    await expect(checkout.getByRole("complementary", { name: "Order summary" }).getByText("Total today")).toBeVisible();
    // Paid: "activating" until the entitlement arrives.
    await page.evaluate(() => (window as unknown as { __paddle: { emit(n: string): void } }).__paddle.emit("checkout.completed"));
    await expect(page.getByText("Thank you — activating…")).toBeVisible();
    // Paddle's webhook, signed: the plan arrives through sync and editing unlocks without a reload.
    expect(await paddleWebhook(stack.server.baseUrl, transactionCompleted(txn))).toBe(200);
    await expect(page.getByRole("dialog", { name: "Welcome, founder" })).toBeVisible();
    await expect(banner).toHaveCount(0);
    await page.getByRole("button", { name: "Start planning" }).click();
    await openNewTask(page);
    await page.context().close();
  });

  test("signup with plan=lifetime opens checkout after first load", async ({ browser }) => {
    const context = await browser.newContext({ baseURL: BILLING_ORIGIN });
    await routePaddleJs(context);
    const page = await context.newPage();
    // The plan survives a switch between sign-in and sign-up.
    await page.goto("/app/signin?plan=lifetime");
    await page.getByRole("link", { name: "Start free" }).click();
    await expect(page).toHaveURL(/\/app\/signup\?plan=lifetime$/);
    const email = uniqueEmail("billing-signup");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByLabel("Code").fill(await stack.code(email, "Your todopia code"));
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(page.locator("[data-testid=shell]")).toBeVisible();
    await expect.poll(async () => (await paddleCalls(page))?.opened.length, { timeout: 15_000 }).toBe(1);
    const txn = stack.paddle.transactions.at(-1)!;
    expect(txn.body.custom_data?.product).toBe("lifetime");
    expect((await paddleCalls(page))!.opened[0]).toMatchObject({ transactionId: txn.id, customer: { email } });
    // The query is gone: a reload opens no second checkout.
    expect(new URL(page.url()).search).toBe("");
    await context.close();
  });
});

test("billing off shows no chip or plan section", async ({ browser }) => {
  // Not one billing request: no offer, no chunk asking the server anything.
  const billingCalls: string[] = [];
  const { page } = await signedInPage(browser, {
    newContext: async (options) => {
      const context = await browser.newContext(options);
      context.on("request", (r) => {
        if (new URL(r.url()).pathname.startsWith("/api/billing")) billingCalls.push(r.url());
      });
      return context;
    },
  });
  await expect(page.locator("[data-trial-chip]")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Plan" })).toHaveCount(0);
  await accountMenu(page, "Settings");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("button", { name: "Account", exact: true })).toBeVisible();
  await expect(settings.getByRole("button", { name: "Plan", exact: true })).toHaveCount(0);
  expect(billingCalls).toEqual([]);
  await page.context().close();
});
