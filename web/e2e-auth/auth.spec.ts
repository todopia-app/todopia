import { expect, test, type Page } from "@playwright/test";
import { accountMenu, createPasswordlessUser, databaseNames, signedInPage, signInHeading, uniqueEmail, waitForCode, openSettings } from "./session";

// The sign-in flows end to end: the real SPA (the normal build) against the real Go server and
// Postgres (see global-setup.ts); every sign-out goes through the account menu. The server's per-IP
// limits (sign-in 10/min; sign-up, reset and delete requests one bucket of 5/min; code verification
// 20/min) all see 127.0.0.1, so the whole suite stays below them: this file uses 2 sign-ups + 1 reset
// request (account.spec.ts adds 1 delete request, funnel-touch.spec.ts 1 sign-up, which also checks the sign-up source) and 4 sign-ins; the other tests start from
// `signedInPage` (no auth call). The per-email code budget (1 per minute, shared by sign-up and reset
// codes) is why the reset test uses a user made by the worker's `dev-session` (no code was ever sent
// to it) instead of signing up first.

const PASSWORD = "correct horse battery";
const NEW_PASSWORD = "another horse stapler";

async function signUp(page: Page, email: string) {
  await page.goto("/app/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Send a code" }).click();
  const { code } = await waitForCode(email, "Your todopia code");
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  // A new account sees the welcome tour once (onboarding spec §5).
  const tour = page.getByRole("dialog", { name: "Welcome to todopia" });
  await tour.getByRole("button", { name: "Skip tour" }).click();
  await expect(tour).toBeHidden();
}

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("sign up, reload, change the password, sign out, sign in with the new one", { tag: "@smoke" }, async ({ page }) => {
  const email = uniqueEmail("life");

  await test.step("sign up with the emailed code", async () => {
    await signUp(page, email);
    await expect.poll(() => databaseNames(page)).toContain("todopia");
  });

  await test.step("a reload shows the shell before any /api/auth/me request", async () => {
    // The shell comes from the cached account; the confirming me() is deferred past the first render.
    await page.addInitScript(() => {
      new MutationObserver((_, observer) => {
        if (!document.querySelector("[data-testid=shell]")) return;
        performance.mark("shell-visible");
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    await expect(page.locator("[data-testid=shell]")).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => performance.getEntriesByType("resource").some((e) => e.name.endsWith("/api/auth/me"))))
      .toBe(true);
    const { shellAt, meAt } = await page.evaluate(() => ({
      shellAt: performance.getEntriesByName("shell-visible")[0]?.startTime,
      meAt: performance.getEntriesByType("resource").find((e) => e.name.endsWith("/api/auth/me"))?.startTime,
    }));
    expect(shellAt).toBeDefined();
    expect(meAt).toBeGreaterThanOrEqual(shellAt!);
  });

  await test.step("change the password in the settings", async () => {
    await openSettings(page, "Account");
    await expect(page).toHaveURL(/\/app\/settings$/);
    await page.getByLabel("Current password").fill(PASSWORD);
    await page.getByLabel("New password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Password changed. Other devices were signed out.")).toBeVisible();
    await page.keyboard.press("Escape"); // closes the settings
  });

  await test.step("sign out through the account menu deletes the local database", async () => {
    await accountMenu(page, "Sign out");
    await expect(signInHeading(page)).toBeVisible();
    await expect.poll(() => databaseNames(page)).not.toContain("todopia");
  });

  await test.step("sign in with the new password", async () => {
    await signIn(page, email, NEW_PASSWORD);
    await expect(page.locator("[data-testid=shell]")).toBeVisible();
  });
});

test("reset sets a first password on an account that has none", async ({ page }) => {
  const email = uniqueEmail("reset");
  createPasswordlessUser(email);

  await page.goto("/app/reset");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send a code" }).click();
  const { code } = await waitForCode(email, "Reset your todopia password");
  await page.getByLabel("Code").fill(code);
  await page.getByLabel("New password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Set password and sign in" }).click();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();

  await accountMenu(page, "Sign out");
  await expect(signInHeading(page)).toBeVisible();
  await signIn(page, email, PASSWORD); // not the new one
  await expect(page.getByRole("alert")).toHaveText("Wrong email or password.");
  await page.getByLabel("Password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
});

test("signing out in one tab signs the other out and deletes the database", async ({ browser }) => {
  const { page: a } = await signedInPage(browser);
  await expect.poll(() => databaseNames(a)).toContain("todopia");

  // Tab B starts signed in from the cached account, with its own open connection to the database.
  const b = await a.context().newPage();
  await b.goto("/app/");
  await expect(b.locator("[data-testid=shell]")).toBeVisible();

  await accountMenu(a, "Sign out");

  await expect(signInHeading(a)).toBeVisible();
  await expect(signInHeading(b)).toBeVisible(); // its socket closes with 4401 (or its reconnect gets a 401): authLost
  await expect.poll(() => databaseNames(a)).not.toContain("todopia"); // not blocked by tab B's connection
  await a.context().close();
});

test("a sign-in submitted during a slow sign-out waits for it", async ({ page }) => {
  const email = uniqueEmail("slow");
  await signUp(page, email);

  const SIGN_OUT_DELAY = 2_000;
  await page.route("**/api/auth/signout", async (route) => {
    await new Promise((r) => setTimeout(r, SIGN_OUT_DELAY));
    await route.continue();
  });
  const events: Array<{ what: string; at: number }> = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/auth/signout")) events.push({ what: "signout request", at: Date.now() });
    if (r.url().endsWith("/api/auth/signin")) events.push({ what: "signin request", at: Date.now() });
  });
  page.on("response", (r) => {
    if (r.url().endsWith("/api/auth/signout")) events.push({ what: "signout response", at: Date.now() });
  });

  // The menu click does not wait for the server: the sign-in screen must show while it still answers.
  await accountMenu(page, "Sign out");
  await expect(signInHeading(page)).toBeVisible();
  await signIn(page, email, PASSWORD);
  await expect(page.locator("[data-testid=shell]")).toBeVisible();

  expect(events.map((e) => e.what)).toEqual(["signout request", "signout response", "signin request"]);
  expect(events[1]!.at - events[0]!.at).toBeGreaterThanOrEqual(SIGN_OUT_DELAY - 200);
});
