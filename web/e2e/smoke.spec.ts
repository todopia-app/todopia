import { expect, test, type Page } from "@playwright/test";

const ME = { user: { id: "u1", email: "me@example.com", hasPassword: true, providers: [] }, workspaceId: "w1" };

// The preview server has no API: a signed-in visitor is simulated with the cached account, a
// confirming me(), and a sync backend that is merely unavailable (503 is retried, never "signed out").
async function signedIn(page: Page) {
  await page.addInitScript((me) => {
    localStorage.setItem("tp.account", JSON.stringify({ userId: me.user.id, workspaceId: me.workspaceId, email: me.user.email }));
  }, ME);
  await page.route("**/api/auth/me", (r) => r.fulfill({ json: ME }));
  await page.route("**/sync/bootstrap*", (r) => r.fulfill({ status: 503, json: { error: "unavailable" } }));
}

// The landing's words are static HTML (ADR 0042): with JavaScript off the page still says what it is. Its scripts (the
// hero's mascot, the demo's frame) only add to it, so the page may carry them (it has since the mascot came).
test("landing renders without scripts", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Your to-do list, finally on your calendar" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start free" }).first()).toBeVisible();
  await expect(page.locator("#goals").getByRole("heading", { level: 2, name: "See the whole road." })).toBeVisible();
  await expect(page.locator("[data-goal-readout]")).toContainText("31,500 / 50,000");
  await expect(page.locator("[data-goal-road-done]")).toHaveAttribute("pathLength", "100");
  await expect(page.locator("[data-goal-road-done]")).toHaveAttribute("stroke-dasharray", /^63\b/);
  await expect(page.locator("#ai").getByRole("heading", { level: 2, name: "Plan by talking to your own AI." })).toBeVisible();
  await expect(page.locator("[data-ai-slots] .ai-slot")).toHaveCount(5);
  await expect(page.locator("#open-source").getByRole("heading", { level: 2, name: "Open source. Yours to keep." })).toBeVisible();
  await context.close();
});

test("app shell mounts", async ({ page }) => {
  await signedIn(page);
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
});

test("app deep link serves the shell", async ({ page }) => {
  await signedIn(page);
  await page.goto("/app/calendar");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
});

test("auth URLs redirect to /app/ while signed in, also via history", async ({ page }) => {
  await signedIn(page);
  await page.goto("/app/signin");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(page).toHaveURL(/\/app\/$/);
  await page.evaluate(() => history.pushState(null, "", "/app/signup"));
  await page.goBack();
  await page.goForward(); // popstate to /app/signup
  await expect(page).toHaveURL(/\/app\/$/);
});

test("a signed-out visitor sees sign-in", async ({ page }) => {
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "unauthenticated" } }));
  await page.route("**/api/auth/providers", (r) => r.fulfill({ json: { providers: [] } }));
  await page.goto("/app/");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.locator("[data-testid=shell]")).toHaveCount(0);
});

test("the sign-in card is centred with a gutter on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 800 });
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "unauthenticated" } }));
  await page.route("**/api/auth/providers", (r) => r.fulfill({ json: { providers: [] } }));
  await page.goto("/app/");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  const card = (await page.getByTestId("auth").boundingBox())!;
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  const left = card.x;
  const right = width - (card.x + card.width);
  expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
  expect(left).toBeGreaterThanOrEqual(16);
});
