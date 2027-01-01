import { expect, test, type Locator, type Page } from "@playwright/test";
import { addDays, blur, calendar, card, createTimedTasks, dayColumn, frame, leftDate, modKey, openSettings, ribbon, signedInPage } from "./session";

// Hide the night (spec 2026-11-30 §2, §5, §7, §8 cases 1, 15, 27) against the real stack, in Chromium (`auth`) and
// WebKit (`auth-webkit`): the switch in Settings → Calendar folds the default night (23:00–07:00, wrapping midnight)
// into two strips; the start handle dragged from 23:00 to 01:00 in one move sets 01:00–07:00 (one strip); a second
// device of the same user follows through sync; a card dragged onto the strip and held there opens the night, lands at
// 03:00, the night collapses and the strip's chip counts it, also after a reload; the switch off brings the full day
// back. Places are read from the body's box and its `--px-per-min` (the open axis is linear) with a pixel of
// tolerance; controls by role and name.

const body = (page: Page) => ribbon(page).locator(".body");
const strips = (page: Page) => calendar(page).locator("[data-night-strip]");
/** The gutter's strip label: the button that opens the night ("Show night hours, 01:00–07:00, N items hidden"). */
const nightLabel = (page: Page) => calendar(page).getByRole("button", { name: /^Show night hours, / });
const COLLAPSED = /(^|\s)night(\s|$)/;
const box = async (l: Locator) => (await l.boundingBox())!;
/** The body's px per minute (the one zoom variable). */
const pxPerMin = (page: Page) => body(page).evaluate((el) => parseFloat((el as HTMLElement).style.getPropertyValue("--px-per-min")));
/** The count chip of the ISO `date`'s column (absent at 0). */
const chipOn = (page: Page, date: string) =>
  calendar(page).locator(".column").filter({ has: page.locator(`.day[data-date="${date}"]`) }).locator("[data-night-chip]");

/** A second device of the same user on the calendar. */
async function secondPage(page: Page): Promise<Page> {
  const other = await page.context().browser()!.newContext({ baseURL: page.url() });
  await other.addCookies(await page.context().cookies());
  const second = await other.newPage();
  await second.goto("/app/");
  await expect(calendar(second)).toBeVisible();
  return second;
}

/** Settings → Calendar → the "Hide night hours" switch set to `on`, then the dialog closed. */
async function setNightHidden(page: Page, on: boolean): Promise<void> {
  await openSettings(page, "Calendar");
  const toggle = page.getByRole("switch", { name: /Hide night hours/ });
  await expect(toggle).toBeChecked({ checked: !on });
  await toggle.click();
  await expect(toggle).toBeChecked({ checked: on });
  await page.getByRole("button", { name: "Close" }).click();
  await expect(calendar(page)).toBeVisible();
}

/** ⌘K, the command's title, its option. */
async function runCommand(page: Page, title: string): Promise<void> {
  await blur(page);
  await page.keyboard.press(`${await modKey(page)}+k`);
  const palette = page.locator('[data-overlay="palette"]');
  await palette.getByRole("combobox", { name: "Search or run a command" }).fill(title);
  await palette.getByRole("option", { name: new RegExp(`^${title}`) }).click();
  await expect(palette).toHaveCount(0);
}

/**
 * Ctrl + wheel steps out at the middle of the grid until the scale stops falling, then asserts the floor (the day fills
 * the grid: the strips keep their height, the visible minutes share the rest). Control is held first: where the browser
 * has gesture events (WebKit) the zoom's wheel listener is attached only while Ctrl is down (see `calendar.spec.ts`).
 */
async function zoomToFloor(page: Page) {
  await page.keyboard.down("Control");
  await frame(page);
  await ribbon(page).evaluate(async (el) => {
    const b = el.querySelector<HTMLElement>(".body")!;
    const px = () => parseFloat(b.style.getPropertyValue("--px-per-min") || "1");
    const r = el.getBoundingClientRect();
    for (let was = Infinity; px() < was; ) {
      was = px();
      el.dispatchEvent(new WheelEvent("wheel", { deltaY: 8, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
      await new Promise((f) => requestAnimationFrame(f));
    }
  });
  await page.keyboard.up("Control");
  // How far the scale is from the floor. Polled: when the header changes its height, the grid fits itself a frame later.
  const off = () =>
    ribbon(page).evaluate((el) => {
      const b = el.querySelector<HTMLElement>(".body")!;
      const strips = Number(b.style.getPropertyValue("--strips") || 0) * (parseFloat(getComputedStyle(b).getPropertyValue("--night-strip")) || 0);
      const floor = Math.max(0.25, (el.clientHeight - b.offsetTop - strips) / Number(b.style.getPropertyValue("--vis-min") || 1440));
      return parseFloat(b.style.getPropertyValue("--px-per-min") || "1") - floor;
    });
  await expect.poll(off).toBeCloseTo(0, 3);
}

/** The card `title` on the ISO `date`, starting at `minute` for `dur` minutes. */
async function expectCard(page: Page, date: string, title: string, minute: number, dur: number) {
  const c = dayColumn(page, date).locator(".card").filter({ hasText: title });
  await expect(c).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(() => c.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--start-min")), { timeout: 10_000 }).toBe(String(minute));
  await expect.poll(() => c.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--dur-min")), { timeout: 10_000 }).toBe(String(dur));
}

test("hide the night: on in Settings, 01:00–07:00 by the handles, synced; a card held on the strip lands at 03:00 and is counted; off brings the day back", async ({ browser }) => {
  test.setTimeout(90_000);
  const { page, workspaceId } = await signedInPage(browser);
  const day = addDays((await leftDate(page))!, 1);
  await createTimedTasks(page, workspaceId, [{ date: day, minute: 600, dur: 60 }], "Nap");
  const title = `Nap ${day} #1`;
  await expectCard(page, day, title, 600, 60);
  const second = await secondPage(page);
  await expect(body(page)).not.toHaveClass(COLLAPSED);
  await expect(strips(page)).toHaveCount(0);

  // On: the default night, 23:00–07:00, wraps midnight: two strips, 00:00–07:00 at the top of the day and 23:00–24:00
  // at its bottom; the label sits on the strip holding the night's start (the bottom one).
  await setNightHidden(page, true);
  await expect(body(page)).toHaveClass(COLLAPSED);
  await expect(strips(page)).toHaveCount(2);
  // WebKit applies the night's styles only when the other stylesheets still loading after the start are in.
  // Until then a strip has no height, and so no box.
  await expect.poll(async () => (await strips(page).nth(1).boundingBox())?.height ?? 0).toBeGreaterThan(0);
  const day0 = await box(body(page));
  const pieces = [await box(strips(page).nth(0)), await box(strips(page).nth(1))].sort((a, b) => a.y - b.y);
  const [top, bottom] = [pieces[0]!, pieces[1]!];
  expect(Math.abs(top.y - day0.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(bottom.y + bottom.height - (day0.y + day0.height))).toBeLessThanOrEqual(1);
  await expect(nightLabel(page)).toHaveCount(1);
  const label = await box(nightLabel(page));
  expect(label.y).toBeGreaterThanOrEqual(bottom.y - 1);
  await expect(strips(second)).toHaveCount(2, { timeout: 10_000 });

  // Open, the open day zoomed out to fit, then the start handle from 23:00 to 01:00 in one move (it holds at 13:00
  // while the range would pass 18 hours and jumps to 06:00 once it is valid again): 01:00–07:00, one command.
  await nightLabel(page).click();
  await expect(body(page)).not.toHaveClass(COLLAPSED);
  const startHandle = calendar(page).getByRole("slider", { name: "Night starts" });
  await expect(startHandle).toHaveAttribute("aria-valuenow", "1380");
  await expect(calendar(page).getByRole("slider", { name: "Night ends" })).toHaveAttribute("aria-valuenow", "420");
  await zoomToFloor(page);
  const gutter = await box(calendar(page).locator(".night-gutter"));
  const handle = await box(startHandle);
  const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + ((60 - 1380) / 1440) * gutter.height, { steps: 30 });
  await page.mouse.up();
  await expect(startHandle).toHaveAttribute("aria-valuenow", "60");
  const collapse = calendar(page).getByRole("button", { name: "Collapse night hours" });
  await expect(collapse).toBeVisible();
  await collapse.click();
  await expect(body(page)).toHaveClass(COLLAPSED);
  await expect(strips(page)).toHaveCount(1);
  const shown = (await nightLabel(page).getAttribute("aria-label"))!;
  expect(shown).toMatch(/, 0 items hidden$/);
  // The second device: one strip, the same range.
  await expect(strips(second)).toHaveCount(1, { timeout: 10_000 });
  await expect(nightLabel(second)).toHaveAttribute("aria-label", shown);

  // A card dragged onto the strip and held there: the night opens (anchored at the strip's top), the drop at 03:00
  // commits 03:00, the night collapses again and the strip's chip counts the card.
  await runCommand(page, "Reset zoom");
  await ribbon(page).evaluate((el) => (el.scrollTop = 0));
  await frame(page);
  const c = await box(card(page, title));
  const grab = { x: c.x + c.width / 2, y: c.y + 10 };
  const strip = await box(strips(page));
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x, grab.y + 10, { steps: 2 });
  await page.mouse.move(grab.x, strip.y + strip.height / 2, { steps: 8 });
  await expect(body(page)).not.toHaveClass(COLLAPSED); // the hold opened it
  expect(Math.abs((await box(body(page))).y + 60 * (await pxPerMin(page)) - strip.y)).toBeLessThanOrEqual(1);
  const at3 = (await box(body(page))).y + 180 * (await pxPerMin(page));
  await page.mouse.move(grab.x, at3 + 10, { steps: 4 });
  await frame(page);
  await page.mouse.up();
  await expect(body(page)).toHaveClass(COLLAPSED);
  await expect(card(page, title)).toHaveCount(0);
  await expect(chipOn(page, day)).toHaveText("1");
  await expect(nightLabel(page)).toHaveAttribute("aria-label", /, 1 item hidden$/);
  await expect(chipOn(second, day)).toHaveText("1", { timeout: 10_000 });

  // After a reload the night is collapsed again (the open state is the device's, not kept) and still counts it; opened,
  // the card is at 03:00.
  await page.reload();
  await expect(body(page)).toHaveClass(COLLAPSED);
  await expect(chipOn(page, day)).toHaveText("1");
  await expect(card(page, title)).toHaveCount(0);
  await nightLabel(page).click();
  await expectCard(page, day, title, 180, 60);
  await expect(chipOn(page, day)).toHaveCount(0);

  // Off: the full day, no strip, the card at 03:00 on both devices.
  await setNightHidden(page, false);
  await expect(body(page)).not.toHaveClass(COLLAPSED);
  await expect(strips(page)).toHaveCount(0);
  await expect(nightLabel(page)).toHaveCount(0);
  await expectCard(page, day, title, 180, 60);
  await expect(strips(second)).toHaveCount(0, { timeout: 10_000 });
  await expectCard(second, day, title, 180, 60);
  await second.context().close();
  await page.context().close();
});
