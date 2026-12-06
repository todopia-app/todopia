import { expect, test, type Page } from "@playwright/test";
import { blur, calendar, createTasksIn, modKey, pressKeys, sidebar, signedInPage, taskRow, openSettings } from "./session";

// The completion sound (a synced user setting, ADR 0011; spec 2026-11-18 §5): completing a task with `x`
// plays the Bubble sound through Web Audio, `⌘K` "Completion sound: Off" silences it, the choice survives
// a reload, and a completion on another device (a second context of the same user) never makes this
// tab play. Headless Chromium has no audio output, so a stub `AudioContext` counts the oscillators started.

interface AudioProbe {
  contexts: number;
  starts: number;
}

/** Replaces `AudioContext` with a stub that counts constructions and oscillator starts on `window.__audio`. */
function installAudioStub(): void {
  const probe: AudioProbe = { contexts: 0, starts: 0 };
  (window as unknown as { __audio: AudioProbe }).__audio = probe;
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  });
  // `connect` returns its target, as the real node does (`o.connect(g).connect(master)`).
  const node = () => ({ connect: <T>(to: T) => to });
  class StubAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    constructor() {
      probe.contexts++;
    }
    resume() {
      return Promise.resolve();
    }
    createGain() {
      return { ...node(), gain: param() };
    }
    createOscillator() {
      return {
        ...node(),
        type: "sine",
        frequency: param(),
        start() {
          probe.starts++;
        },
        stop() {},
      };
    }
  }
  (window as unknown as { AudioContext: unknown }).AudioContext = StubAudioContext;
}

const starts = (page: Page) => page.evaluate(() => (window as unknown as { __audio: AudioProbe }).__audio.starts);

/** The synth is a lazy chunk, loaded when the page is idle: a completion before that is silent, so the tests wait for it. */
async function soundChunkLoaded(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByType("resource").some((e) => /\/sound-[^/]*\.js/.test(e.name))), { timeout: 15_000 })
    .toBe(true);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100))); // the module's evaluation
}

/** Selects the task's row (a focus selects) and completes it with `x`, the way a keyboard user does. */
async function completeWithX(page: Page, title: string): Promise<void> {
  await blur(page);
  await taskRow(page, title).getByRole("button", { name: title, exact: true }).focus();
  await pressKeys(page, ["x"]);
}

const completedToggle = (page: Page) => sidebar(page).getByRole("button", { name: /^Completed \(/ });

test("x plays the completion sound, Off silences it, a reload keeps Off, and another device's completion is silent here", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await page.addInitScript(installAudioStub);
  await page.reload();
  await expect(calendar(page)).toBeVisible();
  await createTasksIn(page, "Inbox", ["Alpha", "Bravo", "Charlie", "Delta"]);
  await soundChunkLoaded(page);
  expect(await starts(page)).toBe(0);

  // Bubble is the default: x on a selected task plays it.
  await completeWithX(page, "Alpha");
  await expect(completedToggle(page)).toHaveText(/Completed \(1\)/);
  await expect.poll(() => starts(page)).toBeGreaterThan(0);
  const played = await starts(page);

  // A second device of the same user (sound still Bubble there) completes a task: it reaches this tab by
  // sync and plays nothing here, the sound belongs to the device whose user completed it.
  const other = await browser.newContext({ baseURL: page.url() });
  await other.addCookies(await page.context().cookies());
  const second = await other.newPage();
  await second.addInitScript(installAudioStub);
  await second.goto("/app/");
  await expect(taskRow(second, "Charlie")).toBeVisible();
  await soundChunkLoaded(second);
  await completeWithX(second, "Charlie");
  await expect.poll(() => starts(second)).toBeGreaterThan(0);
  await expect(completedToggle(page)).toHaveText(/Completed \(2\)/, { timeout: 10_000 });
  expect(await starts(page)).toBe(played);
  await other.close();

  // ⌘K "Completion sound: Off" silences the next completion (choosing Off plays nothing itself).
  await blur(page);
  await page.keyboard.press(`${await modKey(page)}+k`);
  const palette = page.locator('[data-overlay="palette"]');
  await expect(palette).toBeVisible();
  await page.getByRole("combobox", { name: "Search or run a command" }).fill("completion sound off");
  await palette.getByRole("option", { name: /^Completion sound: Off/ }).click();
  await expect(palette).toHaveCount(0);
  await completeWithX(page, "Bravo");
  await expect(completedToggle(page)).toHaveText(/Completed \(3\)/);
  await page.waitForTimeout(300);
  expect(await starts(page)).toBe(played);

  // A synced preference: after a reload the setting is still Off and a completion stays silent.
  await page.reload();
  await expect(calendar(page)).toBeVisible();
  await expect(taskRow(page, "Delta")).toBeVisible();
  await openSettings(page, "Tasks");
  await expect(page.getByRole("radiogroup", { name: "Completion sound" }).getByRole("radio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(calendar(page)).toBeVisible();
  await soundChunkLoaded(page);
  await completeWithX(page, "Delta");
  await expect(completedToggle(page)).toHaveText(/Completed \(4\)/);
  await page.waitForTimeout(300);
  expect(await starts(page)).toBe(0); // the counter restarted with the page

  await page.context().close();
});
