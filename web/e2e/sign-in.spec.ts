import { expect, test, type Page } from "@playwright/test";

// The signed-out form in the built app: what it is made of follows the server's answer (the providers, the cloud's
// trial), and it does not move while the visitor goes through it. The flows with a real server are `e2e-auth/auth.spec.ts`.
test.use({ contextOptions: { reducedMotion: "reduce" } });

async function open(page: Page, path: string, ways: { providers: string[]; trial?: boolean }, waitUntil: "load" | "commit" = "load") {
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "unauthenticated" } }));
  await page.route("**/api/auth/providers", (r) => r.fulfill({ json: ways }));
  await page.route("https://images.unsplash.com/**", (r) => r.abort());
  await page.goto(path, { waitUntil });
}
const landing = (page: Page) => page.getByRole("link", { name: "See how it works" });
const top = async (page: Page) => (await page.getByRole("heading", { level: 1 }).boundingBox())!.y;

test("the cloud: the providers first, the trial, and a way to the landing that keeps the visit's channel", async ({ page }) => {
  await open(page, "/app/signup?utm_source=hn&plan=lifetime", { providers: ["github", "google"], trial: true });
  const ways = page.getByTestId("providers");
  await expect(ways.locator("a, button")).toHaveText([/Google/, /GitHub/, /Email/]);
  await expect(ways.getByRole("link", { name: "Continue with Google" })).toHaveAttribute("href", "/api/auth/oauth/google/start?intent=signin&plan=lifetime&utm_source=hn");
  await expect(page.getByText("Free for 14 days, no card")).toBeVisible();
  await expect(landing(page)).toHaveAttribute("href", "/?utm_source=hn");
  await expect(page.getByRole("textbox")).toHaveCount(0);
});

test("the email's fields open in place, and what was typed stays on the other screen", async ({ page }) => {
  await open(page, "/app/signup?plan=lifetime", { providers: ["google", "github"], trial: true });
  const before = await top(page);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await expect(page.getByLabel("Email")).toBeFocused();
  expect(Math.abs((await top(page)) - before)).toBeLessThanOrEqual(1);
  await page.getByLabel("Email").fill("me@example.com");

  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/signin\?plan=lifetime$/);
  await expect(page.getByLabel("Email")).toHaveValue("me@example.com");
  await expect(page.getByRole("link", { name: "Forgot password?" })).toBeVisible();

  await page.getByRole("button", { name: "Other ways" }).click();
  await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible();
});

test("a refused sign-in says why beside its fields, and not on sign up", async ({ page }) => {
  await open(page, "/app/signin", { providers: [] });
  await page.route("**/api/auth/signin", (r) => r.fulfill({ status: 401, json: { error: "invalid_credentials" } }));
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Wrong email or password.");
  await expect(page.getByLabel("Email")).toHaveAccessibleDescription("Wrong email or password.");
  await page.getByRole("link", { name: "Start free" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the code step leads nowhere else, and goes back to what was typed", async ({ page }) => {
  await open(page, "/app/signup", { providers: ["google"], trial: true });
  await page.route("**/api/auth/signup", (r) => r.fulfill({ status: 202, json: {} }));
  await page.getByRole("button", { name: "Continue with email" }).click();
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await expect(landing(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Use a different email" }).click();
  await expect(page.getByLabel("Email")).toHaveValue("me@example.com");
});

// A self-hosted server has no trial and no landing (its Caddyfile sends `/` back to the app).
test("a self-hosted server: no trial, no landing, the email's fields at once", async ({ page }) => {
  await open(page, "/app/signup", { providers: [], trial: false });
  await expect(page.getByLabel("Email")).toBeFocused();
  await expect(page.getByText("Free for 14 days")).toHaveCount(0);
  await expect(landing(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Other ways" })).toHaveCount(0);
});

test("a server that does not answer leaves the email", async ({ page }) => {
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "unauthenticated" } }));
  await page.route("**/api/auth/providers", () => {}); // never answered
  await page.goto("/app/signin");
  await expect(page.getByLabel("Email")).toBeVisible({ timeout: 10_000 });
});

// ADR 0112: nothing stands beside the form, and the page before the app is the same empty page.
for (const [name, width, height] of [["a desktop", 1440, 900], ["a phone", 390, 844]] as const) {
  test(`${name}: the form alone in the middle, after an empty page of its own colour`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const asked: string[] = [];
    page.on("request", (r) => void asked.push(new URL(r.url()).pathname));
    let start = () => {};
    const held = new Promise<void>((r) => (start = r));
    await page.route("**/assets/app-*.js", async (r) => (await held, r.continue()));
    await open(page, "/app/signup", { providers: ["google"], trial: true }, "commit");

    const colour = (selector: string) => page.locator(selector).evaluate((e) => getComputedStyle(e).backgroundColor);
    await expect(page.locator("#app")).toBeEmpty();
    await expect(page.locator("body > :not(script)")).toHaveCount(1);
    await expect.poll(() => colour("body"), { message: "the stylesheets are in" }).not.toBe("rgba(0, 0, 0, 0)");
    const before = await colour("body");

    start();
    await expect(page.getByRole("heading", { name: "Plan your life on a calendar" })).toBeVisible();
    expect(await colour(".page")).toBe(before);
    const form = (await page.getByTestId("auth").boundingBox())!;
    expect(Math.abs(form.x + form.width / 2 - width / 2)).toBeLessThanOrEqual(1);
    await expect(page.locator("canvas")).toHaveCount(0);

    await page.waitForLoadState("networkidle");
    expect(asked.filter((p) => /mascot|three/.test(p))).toEqual([]);
  });
}
