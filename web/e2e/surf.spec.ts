import { expect, test, type Page } from "@playwright/test";

// The sign-in screens' surf in the built app: a picture before the app, beside the form where there is room for it. Less
// motion is asked for, so no machine loads the game here.
test.use({ contextOptions: { reducedMotion: "reduce" } });

const surfRequests = (page: Page) => {
  const asked: string[] = [];
  page.on("request", (r) => void (/\/app\/surf\/|\/assets\/(surf|ripples|mascot-core)-/.test(r.url()) && asked.push(new URL(r.url()).pathname)));
  return asked;
};

async function signedOut(page: Page) {
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "unauthenticated" } }));
  await page.route("**/api/auth/providers", (r) => r.fulfill({ json: { providers: [] } }));
}

test("the picture is there before the app and stays beside the form", async ({ page }) => {
  await signedOut(page);
  const asked = surfRequests(page);
  let start = () => {};
  const held = new Promise<void>((r) => (start = r));
  await page.route("**/assets/app-*.js", async (r) => (await held, r.continue()));
  await page.goto("/app/signup", { waitUntil: "commit" });
  const splash = page.locator("#surf-splash");
  await expect(splash).toHaveAttribute("data-clear", "");
  await expect(page.getByRole("heading", { name: "Plan your life on a calendar" })).toHaveCount(0);
  const before = (await splash.boundingBox())!;
  start();
  await expect(page.getByRole("heading", { name: "Plan your life on a calendar" })).toBeVisible();
  // The screen's own place for it is the same one: nothing jumps.
  const after = (await page.getByTestId("surf").boundingBox())!;
  for (const k of ["x", "y", "width", "height"] as const) expect(Math.abs(after[k] - before[k]), k).toBeLessThanOrEqual(1);
  await expect(page.getByLabel("Email")).toBeFocused();
  expect(asked.filter((p) => p.startsWith("/assets/"))).toEqual([]);
});

test("a narrow window has the form alone and fetches nothing of the surf", async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 800 });
  await signedOut(page);
  const asked = surfRequests(page);
  await page.goto("/app/signin");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByTestId("surf")).toHaveCount(0);
  expect(asked).toEqual([]);
});

test("a session the device did not know of: the picture goes", async ({ page }) => {
  await page.route("**/api/auth/me", (r) => r.fulfill({ json: { user: { id: "u1", email: "me@example.com", hasPassword: true, providers: [] }, workspaceId: "w1" } }));
  await page.route("**/sync/bootstrap*", (r) => r.fulfill({ status: 503, json: { error: "unavailable" } }));
  await page.goto("/app/signin");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(page.locator("#surf-splash")).toHaveCount(0);
});
