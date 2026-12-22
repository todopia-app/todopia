import type { Locator, Page, Request } from "@playwright/test";

// The specs' own time (ADR 0089): a spec never sleeps. It waits for what it expects, plays what moves by itself at speed,
// and lets time pass on the page's clock to show that nothing happens in it.

/** `n` frames have been drawn. */
export const drawn = (page: Page, n: number) =>
  page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
  }, n);

/** How many times faster than the clock on the wall `sped` runs: a chunk still loads and the engine still works at their own pace. */
const RATE = 12;
const STEP_MS = 100;
/** Real time: a scene of 15 s takes under two. */
const PATIENCE_MS = 20_000;
const LOADED = new Set(["document", "script", "stylesheet", "fetch", "xhr", "image"]);

/**
 * Plays the page `RATE` times faster until `seen` says yes: its timers, frames and clocks by Playwright's clock, its CSS
 * and Web Animations by the browser's playback rate. `seen` is asked after every tenth of the page's second, so what
 * shows for a moment is not missed (`locator.waitFor` and `expect` look up to a second apart, twelve of the page's). The
 * clock stands while a file is on its way: a slow machine's chunk is never late for a scene that waits for it. Needs
 * `page.clock.install()` before the page loads.
 */
export async function sped(page: Page, seen: Locator | (() => Promise<boolean>)): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const loading = new Set<Request>();
  const ask = (r: Request) => LOADED.has(r.resourceType()) && loading.add(r);
  const got = (r: Request) => loading.delete(r);
  page.on("request", ask).on("requestfinished", got).on("requestfailed", got);
  await cdp.send("Animation.enable");
  if (process.env.TP_THROTTLE) await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.TP_THROTTLE) });
  await cdp.send("Animation.setPlaybackRate", { playbackRate: RATE });
  try {
    for (const end = Date.now() + PATIENCE_MS; !(await (typeof seen === "function" ? seen() : seen.isVisible())); ) {
      if (Date.now() > end) throw new Error(`sped: never seen: ${String(seen)}`);
      const next = Date.now() + STEP_MS / RATE;
      if (loading.size === 0) await page.clock.runFor(STEP_MS);
      if (Date.now() < next) await new Promise((r) => setTimeout(r, next - Date.now()));
    }
  } finally {
    page.off("request", ask).off("requestfinished", got).off("requestfailed", got);
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await cdp.detach();
  }
}
