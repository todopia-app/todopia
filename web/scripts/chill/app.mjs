// Opens the app for a picture (`media.mjs`): `stage.ts` in a fresh context on a running Vite, without an account. Everything
// that would reach a server is answered here.

/** What the forecast of every picture says. */
const forecast = (now, sky) => {
  const hour = 3600_000;
  const start = Math.floor(now / hour) * hour - 24 * hour;
  const warmth = { snow: -2, rain: 11, drizzle: 12, thunder: 16, cloudy: 13, fog: 9 }[sky] ?? 19;
  return {
    updated: Math.floor(now / 1000),
    hours: Array.from({ length: 24 * 8 }, (_, i) => {
      const at = new Date(start + i * hour);
      return { t: at.getTime() / 1000, sky, temp: warmth + Math.round(3 * Math.sin(((at.getHours() - 9) / 24) * 2 * Math.PI)), day: at.getHours() > 6 && at.getHours() < 20 };
    }),
    days: Array.from({ length: 8 }, (_, i) => ({ date: new Date(now + i * 24 * hour).toISOString().slice(0, 10), sky, max: warmth + 3, min: warmth - 4, precip: 0 })),
  };
};

/** The day of every picture, a Thursday in spring, by the clock of its place (`timezoneId` below, two hours ahead of UTC). */
export const at = (hour) => new Date(Date.UTC(2027, 4, 13, Math.floor(hour) - 2, Math.round((hour % 1) * 60)));

/**
 * @param {import("playwright").Browser} browser
 * @param {{ base: string, page?: string, lang?: string, size?: [number, number], scale?: number, phone?: boolean, hour?: number, sky?: string, own?: string, still?: boolean }} o
 */
export async function openApp(browser, { base, page: name = "today", lang = "en", size = [1440, 900], scale = 2, phone = false, hour = 9.4, sky, own, still = true }) {
  const context = await browser.newContext({
    viewport: { width: size[0], height: size[1] },
    deviceScaleFactor: scale,
    isMobile: phone,
    hasTouch: phone,
    locale: lang === "en" ? "en-US" : lang,
    timezoneId: "Europe/Berlin",
    reducedMotion: still ? "reduce" : "no-preference",
  });
  await context.addInitScript((language) => localStorage.setItem("tp.lang", language), lang);
  await context.clock.setFixedTime(at(hour));
  await context.routeWebSocket(/\/sync\b/, () => {});
  await context.route(
    (url) => /^\/(api|sync)\//.test(url.pathname),
    (route) => (sky && route.request().url().includes("/api/weather/forecast") ? route.fulfill({ json: forecast(at(hour).getTime(), sky) }) : route.fulfill({ status: 503, body: "" })),
  );
  const address = `${base}/app/${name === "calendar" ? "" : name}${sky ? "?weather=1" : own ? `?own=${own}` : ""}`;
  await context.route(address, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html lang="${lang}"><head><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color"></head><body><div id="app"></div><script type="module" src="/scripts/chill/stage.ts"></script></body></html>`,
    }),
  );
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error("page error:", error.message));
  await page.goto(name === "calendar" ? `${address}#calendar` : address);
  await page.waitForFunction(() => "tpPreviewTheme" in globalThis, undefined, { timeout: 60_000 });
  // Without the menu it is another app than the one sold here: no picture then.
  await page.locator('[data-testid="nav-rail"], [data-testid="nav-bar"]').waitFor({ timeout: 60_000 });
  if (name !== "calendar") {
    await page.locator("main.pp .page").waitFor({ timeout: 60_000 });
    await page.evaluate(async (lang) => {
      const { planner, loadSample } = globalThis.tpLife;
      const { sampleStateIn } = await import("/src/lib/life/domain/sample-state.ts");
      const { doneTasks: _own, ...sample } = sampleStateIn(new Date(), await loadSample(lang));
      // Most of the day is behind her: the plants of the place stand open, and a few are still closed.
      const waiting = new Set(["move", "guitar", "phone", "cook"]);
      const habits = sample.habits.map((habit) => (waiting.has(habit.id) ? habit : { ...habit, val: habit.goal }));
      // One currency and no accounts: what a new planner begins with.
      planner.set({ ...sample, habits, accounts: [], moves: [] });
    }, lang);
  }
  return page;
}

/** Another theme over the same page. */
export async function wear(page, theme) {
  await page.evaluate((id) => globalThis.tpPreviewTheme(id), theme);
  await page.waitForFunction((id) => document.documentElement.dataset.theme === id, theme);
  await page.evaluate(() => document.fonts.ready);
}
