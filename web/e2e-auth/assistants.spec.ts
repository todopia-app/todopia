import { expect, test, type Page } from "@playwright/test";
import { startFakeAssistant, type FakeAssistant } from "./fake-assistant";
import { bar, blur, openSettings, signInHeading, signedInPage, todayIso, uniqueEmail, waitForCode } from "./session";
import { AUTH_ORIGIN } from "./stack";

// AI assistants end to end (spec 2026-12-13-ai-assistants-design.md §1.2, §1.1, §3, §4, §7): a fake assistant on this
// computer (`fake-assistant.ts`: dynamic registration, PKCE, a loopback callback) opens the authorization address in
// the browser, the person allows it on the consent page `/app/connect/<request>`, the callback gets the code, the
// assistant trades it for tokens and creates a task through the tools, the open app shows it, Settings → AI assistants
// lists the connection and the change, Undo takes the task away again, Money, unticked on the consent page, opens to it with its switch, and Disconnect ends the assistant's access.
// And Review Focus 1: a new person signs up from the consent page and still gets the consent, the welcome tour not
// covering it (it opens once the consent is closed). The browser tests of `ConsentPage` and `AssistantsSection` cover the copy and the states; the Go tests
// the whole authorization server and the tools.

const NAME = "Test Agent";
const consent = (page: Page) => page.getByRole("dialog", { name: `Connect ${NAME} to todopia` });
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const tour = (page: Page) => page.getByRole("dialog", { name: "Welcome to todopia" });

let fake: FakeAssistant | undefined;
test.afterEach(async () => {
  await fake?.stop();
  fake = undefined;
});

test("an assistant connects, creates a task, and its change is undone", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const today = await todayIso(page);
  await blur(page);
  fake = await startFakeAssistant(NAME);

  // The assistant opens the authorization address in the person's browser (a tab of the same profile); todopia sends
  // it to the consent page.
  const tab = await page.context().newPage();
  await tab.goto(fake.authorizeUrl);
  await expect(tab).toHaveURL(/\/app\/connect\/[0-9a-f-]{36}$/);
  const dialog = consent(tab);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("An app on this computer", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Only allow apps you trust.")).toBeVisible();
  await expect(dialog.getByRole("switch", { name: "Create and edit tasks" })).toBeChecked();
  // A first assistant finds Money and the Journal ticked (ADR 0103); this person keeps Money to themselves.
  await expect(dialog.getByRole("checkbox", { name: "Journal" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "Money" })).toBeChecked();
  await dialog.getByRole("checkbox", { name: "Money" }).uncheck();
  await dialog.getByRole("button", { name: "Allow", exact: true }).click();

  // The browser goes back to the assistant with the code.
  const back = await fake.callback;
  expect(back).toEqual({ code: expect.stringMatching(/^tpc_/), state: fake.state, iss: AUTH_ORIGIN, error: null });
  await expect(tab.getByText("You can close this window.")).toBeVisible();
  await tab.close();
  const tokens = await fake.exchange(back.code!);
  expect(tokens.scope.split(" ").sort()).toEqual(["tasks:read", "tasks:write"]);

  // The assistant plans a task for today; the open app shows it.
  const title = `Call the plumber ${Date.now().toString(36)}`;
  const created = await fake.callTool(tokens.access_token, "create_tasks", { tasks: [{ title, schedule: { date: today } }], summary: "Planned the plumber" });
  expect(created.status).toBe(200);
  expect(created.body?.result?.isError ?? false).toBe(false);
  await expect(bar(page, title)).toBeVisible();

  // Settings → AI assistants lists the connection and the change.
  await openSettings(page, "AI assistants");
  const connected = settings(page).getByRole("list", { name: "Connected assistants" });
  await expect(connected.getByText(`${NAME} · on a computer`).first()).toBeVisible();
  await expect(connected.getByText("Can view and change")).toBeVisible();
  const changes = settings(page).getByRole("list", { name: "Recent changes" });
  await expect(changes.getByText("Planned the plumber").first()).toBeVisible();

  // Undo takes the task away again.
  await changes.getByRole("button", { name: "Undo Planned the plumber" }).click();
  await expect(changes.getByText("Undone", { exact: true })).toBeVisible();
  await expect(bar(page, title)).toHaveCount(0);

  // Money, unticked when connecting, is closed to it until the person turns it on here (ADR 0101, ADR 0103).
  const spend = () => fake!.callTool(tokens.access_token, "record_money", { entries: [{ amount: 4.5, category: "food", name: "Coffee" }], summary: "Wrote down the coffee" });
  expect((await spend()).body?.result).toMatchObject({ isError: true });
  const money = settings(page).getByRole("switch", { name: "Money" });
  await expect(money).not.toBeChecked();
  await money.click();
  await expect.poll(async () => (await spend()).body?.result?.isError ?? false).toBe(false);

  // Disconnect ends the assistant's access: its next call is refused.
  await connected.getByRole("button", { name: `Disconnect ${NAME} · on a computer` }).click();
  const ask = page.getByRole("dialog", { name: `Disconnect ${NAME}?` });
  await ask.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(settings(page).getByText("No assistant connected yet.")).toBeVisible();
  expect((await fake.callTool(tokens.access_token, "get_lists", {})).status).toBe(401);
  await page.context().close();
});

test("a new account signs up from the connect page and still sees the consent", async ({ browser }) => {
  // Its own client address (the preview forwards the header; the server trusts it from a loopback peer, as from Caddy):
  // the auth suite's sign-ups share one per-address budget of 5 a minute (auth.spec.ts), and this one stays out of it.
  const context = await browser.newContext({ baseURL: AUTH_ORIGIN, extraHTTPHeaders: { "X-Forwarded-For": "198.51.100.17" } });
  const page = await context.newPage();
  fake = await startFakeAssistant(NAME);

  // Signed out, the consent route shows the sign-in; the person creates an account instead.
  await page.goto(fake.authorizeUrl);
  await expect(page).toHaveURL(/\/app\/connect\/[0-9a-f-]{36}$/);
  await expect(signInHeading(page)).toBeVisible();
  await page.getByRole("link", { name: "Start free" }).click();
  await expect(page).toHaveURL(/\/app\/signup$/);
  const email = uniqueEmail("assistant");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
  const { code } = await waitForCode(email, "Your todopia code");
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Confirm" }).click();

  // Signed in, the request comes back: the consent opens, and the new account's welcome tour does not cover it, even
  // once the planner has caught up (the moment the tour would open by itself).
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(consent(page)).toBeVisible();
  await expect(page).toHaveURL(/\/app\/connect\/[0-9a-f-]{36}$/);
  const consentUrl = page.url();
  await expect(page.locator("[data-sync=synced]")).toBeAttached();
  await expect(tour(page)).toHaveCount(0);

  // The tour only waited for the consent: closing it without an answer (Esc) lets the tour open on the planner, and
  // Back returns to the request, still waiting.
  await page.keyboard.press("Escape");
  await expect(consent(page)).toHaveCount(0);
  await expect(tour(page)).toBeVisible();
  await tour(page).getByRole("button", { name: "Start planning" }).click();
  await expect(tour(page)).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(consentUrl);
  await expect(consent(page)).toBeVisible();
  await consent(page).getByRole("button", { name: "Allow", exact: true }).click();
  const back = await fake.callback;
  expect(back).toEqual({ code: expect.stringMatching(/^tpc_/), state: fake.state, iss: AUTH_ORIGIN, error: null });
  expect((await fake.exchange(back.code!)).access_token).toMatch(/^tpa_/);
  await context.close();
});
