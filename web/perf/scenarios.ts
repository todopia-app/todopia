import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type BrowserContext, type CDPSession, type Page } from "@playwright/test";
import { routeUnsplashImages } from "../e2e-auth/fake-unsplash";
import { atEight, loadedWeek, pressable, scrollDays, still, synced, VIEWPORT, zoom } from "../e2e-auth/loaded-week";
import { blur, calendar, compactEditor, createAccount, devSeedTasks, leftDate, modKey, openAccountPage, pressKeys, sidebar } from "../e2e-auth/session";
import { AUTH_ORIGIN } from "../e2e-auth/stack";
import { leans, type Samples } from "./verdict.mjs";

// What `make perf` times (ADR 0091): the main thread's processor milliseconds (`ThreadTime`: another program's work does not
// count) of the everyday actions, in the base and in the change. Three pages stay open: the base twice and the change, each
// with an account of its own seeded alike, so one page's edits are not another's deltas. A round takes them there and back
// (base, change, base′, base′, change, base) and the next round starts with another page: whatever heats up or cools down
// does it to all three, and how far the two bases lie apart says what this machine invents (`verdict.mjs`).

/** The two pages of the base and the one of the change. */
const PAGES = ["base", "again", "change"] as const;
type Which = (typeof PAGES)[number];
const THERE: Which[][] = [["base", "change", "again"], ["change", "again", "base"], ["again", "base", "change"]];

const OUT = process.env.TP_PERF_OUT ?? "";
/** The rows of the table keep the order of the scenarios. */
let order = 0;
const ONLY = (process.env.TP_PERF_ONLY ?? "").toLowerCase();

/** A page of one build with its clock. */
interface Subject {
  page: Page;
  cdp: CDPSession;
}

interface Scenario {
  name: string;
  /** What one unit is: the milliseconds are given per it. */
  per: string;
  /** The target of the foundation spec's §12.1, for the reader. */
  target: string;
  rounds: number;
  /** Does it once and returns the milliseconds per unit; leaves the page as it was. */
  sample: (s: Subject) => Promise<number>;
}

/** The main thread's processor time so far, in milliseconds; a navigation starts it again from zero. */
const clock = async ({ cdp }: Subject) => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "ThreadTime")!.value * 1000;

/** What `act` cost the main thread. */
async function busy(s: Subject, act: () => Promise<unknown>): Promise<number> {
  const from = await clock(s);
  await act();
  return (await clock(s)) - from;
}

/** `n` frames have been drawn. */
const frames = (page: Page, n: number) =>
  page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
  }, n);

/** Runs the scenarios `ONLY` leaves over the three pages `open` makes, and writes the samples for `run.mjs`. */
async function compare(browser: Browser, open: (o: { context: Parameters<Browser["newContext"]>[0] }) => Promise<Page>, scenarios: Scenario[]) {
  const wanted = scenarios.filter((s) => s.name.includes(ONLY));
  test.skip(wanted.length === 0, "left out by ONLY");
  const contexts: BrowserContext[] = [];
  const subjects = {} as Record<Which, Subject>;
  for (const which of PAGES) {
    const cookie = { name: "tp-perf", value: which === "change" ? "change" : "base", domain: new URL(AUTH_ORIGIN).hostname, path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" as const };
    const page = await open({ context: { viewport: VIEWPORT, storageState: { cookies: [cookie], origins: [] } } });
    contexts.push(page.context());
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    subjects[which] = { page, cdp };
  }
  const renderer = await subjects.base.page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl");
    return gl ? String(gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)) : "no WebGL";
  });
  expect(renderer, "the browser draws on the GPU").not.toMatch(/SwiftShader|llvmpipe|no WebGL/i);

  mkdirSync(OUT, { recursive: true });
  for (const { name, per, target, rounds, sample } of wanted) {
    // The first times load chunks, fill caches and compile what is hot.
    for (let i = 0; i < 2; i++) for (const which of PAGES) await sample(subjects[which]);
    const take = async () => {
      const taken: Samples[] = [];
      for (let i = 0; i < rounds; i++) {
        const round: Samples = { base: [], again: [], change: [] };
        const there = THERE[i % THERE.length]!;
        for (const which of [...there, ...there.toReversed()]) round[which].push(await sample(subjects[which]));
        taken.push(round);
      }
      return taken;
    };
    const first = await take();
    const second = leans(first) ? await take() : undefined;
    writeFileSync(join(OUT, `${String(order++).padStart(2, "0")}.json`), JSON.stringify({ name, per, target, first, second }));
  }
  for (const c of contexts) await c.close();
}

const undo = async (page: Page) => page.keyboard.press(`${await modKey(page)}+z`);

/** Reloads the page and waits, in the page itself, for what `selector` counts and for the engine. */
const reopen = (selector: string, count: number) => async (s: Subject) => {
  await s.page.reload({ waitUntil: "commit" });
  await s.page.waitForFunction(([selector, count]) => document.querySelectorAll(selector as string).length >= (count as number) && document.querySelector('[data-sync="synced"]'), [selector, count] as const);
  await frames(s.page, 10);
  return clock(s);
};

test("the calendar", async ({ browser }) => {
  let week = "";
  const open = async (o: Parameters<typeof loadedWeek>[1] & object) => {
    const loaded = await loadedWeek(browser, o);
    week = loaded.week;
    return loaded.page;
  };
  const drops = 2;
  const letters = "Quarterly";
  await compare(browser, open, [
    { name: "open the week", per: "load", target: "≤ 500 ms", rounds: 3, sample: reopen(".card:not(.virtual)", 550) },
    {
      name: "zoom",
      per: "frame",
      target: "≤ 16.7 ms",
      rounds: 3,
      sample: async (s) => {
        let drawn = 0;
        const ms = await busy(s, async () => (drawn = await zoom(s.page)));
        return ms / drawn;
      },
    },
    {
      name: "scroll 30 days",
      per: "frame",
      target: "≤ 16.7 ms",
      rounds: 3,
      sample: async (s) => {
        const ms = await busy(s, () => scrollDays(s.page, 30, 60));
        await still(s.page);
        await s.page.keyboard.press("t");
        await still(s.page);
        expect(await leftDate(s.page)).toBe(week);
        return ms / 60;
      },
    },
    {
      name: "jump 5 weeks back",
      per: "jump",
      target: "",
      rounds: 3,
      sample: async (s) => {
        await scrollDays(s.page, 35, 5);
        await still(s.page);
        const ms = await busy(s, async () => {
          await s.page.keyboard.press("t");
          await still(s.page);
        });
        await expect.poll(() => leftDate(s.page)).toBe(week);
        return ms;
      },
    },
    {
      name: "drop a card",
      per: "drop",
      target: "", // of its first frame only: the whole of it is timed here
      rounds: 3,
      sample: async (s) => {
        const { page } = s;
        await atEight(page);
        const cards = await pressable(page);
        let ms = 0;
        for (const c of cards.slice(0, drops)) {
          await page.mouse.move(c.x, c.y);
          await page.mouse.down();
          await page.mouse.move(c.x + 100, c.y + 45, { steps: 4 });
          await frames(page, 2);
          await expect(calendar(page).locator(".overlay .ghost")).toHaveCount(1);
          ms += await busy(s, async () => {
            await page.mouse.up();
            await frames(page, 10);
          });
          await undo(page);
          await synced(page);
          await still(page);
        }
        return ms / drops;
      },
    },
    {
      name: "a letter in the title",
      per: "letter",
      target: "≤ 16 ms",
      rounds: 3,
      sample: async (s) => {
        const { page } = s;
        await atEight(page);
        const c = (await pressable(page))[0]!;
        await page.mouse.click(c.x, c.y);
        const title = compactEditor(page).getByRole("textbox", { name: "Task title" });
        await title.press("End");
        const ms = await busy(s, async () => {
          for (const letter of letters) {
            await page.keyboard.press(letter);
            await frames(page, 2);
          }
        });
        for (const _ of letters) await page.keyboard.press("Backspace");
        await page.keyboard.press("Escape");
        await expect(compactEditor(page)).toHaveCount(0);
        await synced(page);
        await blur(page);
        return ms / letters.length;
      },
    },
  ]);
});

test("10 000 tasks", async ({ browser }) => {
  const open = async (o: { context: Parameters<Browser["newContext"]>[0] }) => {
    const account = await createAccount();
    await devSeedTasks(account, 10_000, { backlog: 0.2, tags: 20 });
    const page = await openAccountPage(browser, account, { ...o, beforeGoto: async (ctx) => void (await routeUnsplashImages(ctx)) });
    await synced(page);
    await expect(sidebar(page).locator("[data-task-id]").first()).toBeVisible();
    await blur(page);
    return page;
  };
  const query = "budget";
  await compare(browser, open, [
    { name: "open 10 000 tasks", per: "load", target: "≤ 500 ms", rounds: 3, sample: reopen("[data-task-id]", 10) },
    {
      name: "complete a task",
      per: "task",
      target: "", // of its first frame only: the whole of it is timed here
      rounds: 3,
      sample: async (s) => {
        await blur(s.page);
        await pressKeys(s.page, ["j"]);
        let ms = 0;
        for (let i = 0; i < 2; i++) {
          ms += await busy(s, async () => {
            await s.page.keyboard.press("x");
            await frames(s.page, 30); // the row leaves with its animation
          });
          await undo(s.page);
          await synced(s.page);
          await frames(s.page, 20);
        }
        return ms / 2;
      },
    },
    {
      name: "search",
      per: "letter",
      target: "≤ 16 ms",
      rounds: 3,
      sample: async (s) => {
        const field = sidebar(s.page).getByRole("searchbox");
        await field.focus();
        const ms = await busy(s, async () => {
          for (let i = 0; i < 2; i++) {
            for (const letter of query) {
              await s.page.keyboard.press(letter);
              await frames(s.page, 4); // the worker's answer and its rows
            }
            await field.fill("");
            await frames(s.page, 4);
          }
        });
        await expect(sidebar(s.page).locator("mark")).toHaveCount(0);
        await blur(s.page);
        return ms / (2 * query.length);
      },
    },
  ]);
});
