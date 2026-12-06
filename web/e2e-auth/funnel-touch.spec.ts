import { expect, test } from "@playwright/test";
import { FAKE_UMAMI_WEBSITE, umamiLog } from "./fake-umami";
import { signupSource, uniqueEmail, waitForCode } from "./session";

// The funnel's touch end to end (funnel analytics spec §5.1–§5.3): a visit with a UTM tag reaches the landing, its
// links carry the tag into the app, the email sign-up sends it with the account, and the server's goals reach Umami
// (the suite's fake, `fake-umami.ts`) under that channel; the same sign-up stores the optional "How did you hear about
// todopia?" line (billing spec §5.9). One sign-up request of the suite's per-IP budget (auth.spec.ts).

const PASSWORD = "correct horse battery";

test("a UTM visit carries its channel from the landing through sign-up to the server's goal", async ({ page }) => {
  const tag = `e2e-${Date.now().toString(36)}`;
  const isPageview = (path: string) => (r: { url(): string; method(): string; postDataJSON(): unknown }) =>
    r.method() === "POST" && new URL(r.url()).pathname === "/api/e" && (r.postDataJSON() as { url?: string }).url === path;

  // The test stands for a person: Playwright's browser says navigator.webdriver, which the tracker skips (lib/stats).
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));

  await test.step("the landing counts the visit and decorates its links", async () => {
    const pageview = page.waitForRequest(isPageview(`/?utm_source=${tag}`));
    await page.goto(`/?utm_source=${tag}`);
    await pageview;
    await expect(page.locator('a[href^="/api/auth/oauth/google/start"]').first()).toHaveAttribute(
      "href",
      `/api/auth/oauth/google/start?intent=signin&utm_source=${tag}`,
    );
    await expect(page.locator('a[href^="/app/signup?plan=pro-yearly"]')).toHaveAttribute("href", `/app/signup?plan=pro-yearly&utm_source=${tag}`);
    await expect(page.locator('a[href^="/app/demo"]').first()).not.toHaveAttribute("href", /utm_/);
  });

  await test.step("the app counts its normalized path with the tag", async () => {
    const href = await page.locator(`a[href="/app/signup?utm_source=${tag}"]`).first().getAttribute("href");
    const pageview = page.waitForRequest(isPageview(`/app/signup?utm_source=${tag}`));
    await page.goto(href!);
    await pageview;
  });

  await test.step("the email sign-up sends the touch and the source, and the server's goal carries the channel", async () => {
    const email = uniqueEmail("funnel");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByLabel("How did you hear about todopia? (optional)").fill("  a friend's newsletter ");
    await page.getByRole("button", { name: "Send a code" }).click();
    const { code } = await waitForCode(email, "Your todopia code");
    await page.getByLabel("Code").fill(code);
    const verify = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/auth/signup/verify");
    await page.getByRole("button", { name: "Create account" }).click();
    expect((await verify).postDataJSON()).toMatchObject({ attribution: { utm_source: tag }, source: "a friend's newsletter" });
    await expect(page.locator("[data-testid=shell]")).toBeVisible();
    expect(signupSource(email)).toBe("a friend's newsletter");

    await expect
      .poll(async () => (await umamiLog()).find((e) => e.payload.name === "signup" && e.payload.data?.channel === tag)?.payload)
      .toMatchObject({ website: FAKE_UMAMI_WEBSITE, url: `/app?utm_source=${tag}` });
    // The pageviews' forwarding is not asserted here: the collector's per-IP limit (60 a minute) sees the whole suite as
    // 127.0.0.1 and drops some of them in a full run. api/statsapi's integration tests cover it.
  });
});
