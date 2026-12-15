import { expect, test, type Page } from "@playwright/test";
import { metnoLog } from "./fake-metno";
import { modKey, openSettings, signedInPage, todayIso } from "./session";
import { AUTH_ORIGIN } from "./stack";

// The weather through the real app, the real Go server (its MET client, its embedded GeoNames index) and a fake MET
// Norway (weather spec §9): turn it on in Settings, pick Oslo, the day's chip and the hourly marks, the device cache
// across a reload with the network cut, the chip's colour following the theme, and what the server sent upstream.

const chip = (page: Page, date: string) => page.locator(`.date-cell[data-date="${date}"] [data-weather-day]`);
const hourMarks = (page: Page) => page.locator("[data-weather-hour]");

async function runCommand(page: Page, title: string): Promise<void> {
  await page.keyboard.press(`${await modKey(page)}+k`);
  await page.getByRole("combobox", { name: "Search or run a command" }).fill(title);
  await page.keyboard.press("Enter");
}

test("weather on in Settings with a place shows the day's chip; ⌘K switches the hourly marks; the chip paints from the device cache offline", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const today = await todayIso(page);
  await expect(page.locator("[data-weather-day]")).toHaveCount(0);

  await openSettings(page, "Weather");
  await page.getByRole("radio", { name: "By day", exact: true }).click();
  await page.getByRole("textbox", { name: "Search for a place" }).fill("Oslo");
  await page.getByRole("button", { name: /^Oslo/ }).first().click();
  await expect(page.getByText("Weather data:")).toBeVisible();
  await page.keyboard.press("Escape");

  await expect(chip(page, today)).toBeVisible();
  await expect(chip(page, today)).toHaveAttribute("aria-label", /\d/);
  await expect(hourMarks(page)).toHaveCount(0);

  await runCommand(page, "Weather: By day and hour");
  await expect(hourMarks(page).first()).toBeAttached();
  await runCommand(page, "Weather: Off");
  await expect(page.locator("[data-weather-day]")).toHaveCount(0);
  await expect(hourMarks(page)).toHaveCount(0);

  await runCommand(page, "Weather: By day");
  await expect(chip(page, today)).toBeVisible();

  // The forecast is on the device: with the endpoints cut a reload still paints the chip.
  await expect.poll(() => page.evaluate(() => localStorage.getItem("tp.weather.v1") !== null)).toBe(true);
  await page.route("**/api/weather/**", (r) => r.abort());
  await page.reload();
  await expect(chip(page, today)).toBeVisible();
  await page.context().close();
});

test("the chip takes its colour from the theme", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const today = await todayIso(page);
  await openSettings(page, "Weather");
  await page.getByRole("radio", { name: "By day", exact: true }).click();
  await page.getByRole("textbox", { name: "Search for a place" }).fill("Oslo");
  await page.getByRole("button", { name: /^Oslo/ }).first().click();
  await page.keyboard.press("Escape");

  // The chip sets no colour of its own: it is the date cell's text colour (a token), in each scheme, at its own alpha
  // (quiet UI polish: the token mixed toward transparent).
  const opaque = (c: string) => c.replace(/ \/ [\d.]+\)$/, ")");
  const colours = async () => {
    const c = chip(page, today);
    await expect(c).toBeVisible();
    return { chip: opaque(await c.evaluate((e) => getComputedStyle(e).color)), cell: await page.locator(`.date-cell[data-date="${today}"]`).evaluate((e) => getComputedStyle(e).color) };
  };
  await page.emulateMedia({ colorScheme: "light" });
  const light = await colours();
  expect(light.chip).toBe(light.cell);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(async () => (await colours()).chip).not.toBe(light.chip);
  const dark = await colours();
  expect(dark.chip).toBe(dark.cell);
  await page.context().close();
});

test("the server asks MET with the app's User-Agent and a point rounded to two decimals", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await openSettings(page, "Weather");
  await page.getByRole("radio", { name: "By day", exact: true }).click();
  await page.getByRole("textbox", { name: "Search for a place" }).fill("Oslo");
  await page.getByRole("button", { name: /^Oslo/ }).first().click();
  await page.keyboard.press("Escape");
  await expect(chip(page, await todayIso(page))).toBeVisible();

  const log = (await metnoLog()).filter((r) => r.path.endsWith("/locationforecast/2.0/compact"));
  expect(log.length).toBeGreaterThan(0);
  for (const r of log) {
    // MET's terms: the app and a way to reach its operator, the instance's own origin (TP_PUBLIC_ORIGIN).
    const [app, origin, ...rest] = r.userAgent.split(" ");
    expect(app).toMatch(/^todopia\/\S+$/);
    expect(origin).toBe(AUTH_ORIGIN);
    expect(rest).toEqual([]);
    expect(r.query.lat).toMatch(/^-?\d+(\.\d{1,2})?$/);
    expect(r.query.lon).toMatch(/^-?\d+(\.\d{1,2})?$/);
  }
  await page.context().close();
});
