import { expect, test, type Page } from "@playwright/test";
import { softwareWebGL } from "../test/webgl";

// The game itself beside the sign-in form. It needs a real GPU (`gate.ts` leaves a software one with the picture), so it
// skips on hosted CI.
test.use({ channel: "chromium", launchOptions: { args: ["--enable-gpu"] }, contextOptions: { reducedMotion: "no-preference" }, viewport: { width: 1200, height: 800 } });

/** How bright the place of the picture is on the screen, 0 … 255. */
async function brightness(page: Page, what: ReturnType<Page["locator"]>) {
  const { x, y, width, height } = (await what.boundingBox())!;
  const png = (await page.screenshot({ clip: { x, y, width, height } })).toString("base64");
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const g = Object.assign(document.createElement("canvas"), { width: 32, height: 32 }).getContext("2d")!;
    g.drawImage(img, 0, 0, 32, 32);
    const { data: px } = g.getImageData(0, 0, 32, 32);
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += px[i]! + px[i + 1]! + px[i + 2]!;
    return sum / ((px.length / 4) * 3);
  }, png);
}

test("a window without the focus shows the game's first moment, as bright as the picture before it", async ({ page, browser }) => {
  test.skip(await softwareWebGL(browser), "no GPU here: the screen keeps its picture");
  await page.addInitScript(() => (document.hasFocus = () => false));
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "unauthenticated" } }));
  await page.route("**/api/auth/providers", (r) => r.fulfill({ json: { providers: [] } }));
  let start = () => {};
  const held = new Promise<void>((r) => (start = r));
  await page.route("**/assets/surf-*.js", async (r) => (await held, r.continue()));
  await page.goto("/app/signin");
  await expect(page.locator("#surf-splash")).toHaveAttribute("data-clear", "");
  const picture = await brightness(page, page.getByTestId("surf"));
  start();
  await expect(page.locator("#surf-splash")).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("surf-score")).toBeAttached();
  expect(await brightness(page, page.getByTestId("surf"))).toBeGreaterThan(picture * 0.7);
});
