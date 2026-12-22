import { expect, test, type Browser, type Page } from "@playwright/test";
import { countWork, expectWithin } from "../test/work";
import { routeUnsplashImages } from "./fake-unsplash";
import {
  addDays, ageDone, backlogPanel, blur, browserWeekStart, WORK_COVER, calendar, compactEditor, createAccount, devSeedSeries, devSeedTasks, devSeedWeek, leftDate, modClick, modKey, moveTimedTask,
  openAccountPage, openDatePanel, pressKeys, ribbon, seedList, seedTrash, selectedCount, selectedRow, sidebar, trashEntry, trashPanel, trashThroughServer, type TimedSlot,
} from "./session";

// What the everyday actions make the browser do, counted (`test/work.ts`; ceilings in `perf/ceilings.json`, ADR 0089): the
// elements restyled, laid out, added and removed, the cards and rows touched, the writes. The times are `make perf`'s.
// The calendar holds 500 timed tasks and 50 repeating series in the week on screen (spec M3a §10.2), one task in eight
// with a cover; the sidebar 10 000 tasks, a fifth of them in the backlog. Every test has a page of its own: the counts
// depend on what the page did before.
const VIEWPORT = { width: 1440, height: 900 };
const synced = (page: Page) => expect(page.locator('[data-sync="synced"][data-pending="0"]')).toBeAttached({ timeout: 60_000 });

/** Runs `act` once unmeasured (its chunks load, its caches fill), then counted, and holds the count to its ceiling. */
async function hold(page: Page, name: string, act: () => Promise<unknown>, undo: () => Promise<unknown> = async () => {}) {
  await act();
  await undo();
  await atRest(page);
  const work = await countWork(page, () => act().then(() => atRest(page)));
  expectWithin(name, work);
  await undo();
  await atRest(page);
}

/** The app at rest: synced, nothing moving in the calendar. Counted too: whether the server's answer arrives within a frame or two is chance. */
async function atRest(page: Page) {
  await synced(page);
  await still(page);
}

/** The ribbon has neither scrolled nor changed its days for ten frames. */
const still = (page: Page) =>
  ribbon(page).evaluate(async (el) => {
    const now = () => `${el.scrollLeft} ${el.scrollTop} ${el.querySelectorAll(".day[data-date]").length}`;
    for (let was = now(), quiet = 0; quiet < 10; ) {
      await new Promise((r) => requestAnimationFrame(r));
      quiet = now() === was ? quiet + 1 : 0;
      was = now();
    }
  });

/** Ctrl+wheel steps of ±16, one a frame: 1 → 4 → the floor (the day fills the grid) → 1. */
const zoom = (page: Page) =>
  ribbon(page).evaluate(async (el) => {
    const px = () => parseFloat(el.querySelector<HTMLElement>(".body")!.style.getPropertyValue("--px-per-min") || "1");
    const box = el.getBoundingClientRect();
    const wheel = async (deltaY: number) => {
      el.dispatchEvent(new WheelEvent("wheel", { deltaY, ctrlKey: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, bubbles: true, cancelable: true }));
      await new Promise((r) => requestAnimationFrame(r));
    };
    while (px() < 4) await wheel(-16);
    for (let was = Infinity; px() < was; ) {
      was = px();
      await wheel(16);
    }
    while (px() < 1) await wheel(-16);
  });

/** `days` columns to the right in `steps` frames. */
const scrollDays = (page: Page, days: number, steps: number) =>
  ribbon(page).evaluate(
    async (el, [days, steps]) => {
      const canvas = el.querySelector<HTMLElement>(".canvas")!;
      const colW = parseFloat(canvas.querySelector<HTMLElement>(".days")!.style.width) / parseFloat(canvas.style.getPropertyValue("--canvas-days"));
      const dx = days! * colW;
      let carry = 0;
      for (let i = 0; i < steps!; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const want = el.scrollLeft + dx / steps! + carry;
        el.scrollLeft = want;
        carry = want - el.scrollLeft;
      }
    },
    [days, steps],
  );

/** A page with the loaded week on screen, synced. */
async function loadedWeek(browser: Browser) {
  const account = await createAccount();
  let week = "";
  let tasks: Array<{ id: string } & TimedSlot> = [];
  const page = await openAccountPage(browser, account, {
    context: { viewport: VIEWPORT, reducedMotion: "reduce" },
    beforeGoto: async (ctx, p) => {
      await routeUnsplashImages(ctx);
      week = await browserWeekStart(p);
      tasks = await devSeedWeek(p, account, week, 500, WORK_COVER);
      await devSeedSeries(p, account, week, 50);
    },
  });
  await blur(page);
  await expect(calendar(page).locator(".card:not(.virtual)")).toHaveCount(550, { timeout: 30_000 });
  await synced(page);
  await atEight(page);
  return { page, workspaceId: account.workspaceId, week, tasks };
}

/** 08:00 at the top of the grid: the app opens at the present hour, and the cards in view, so the counts, would follow the clock. */
const atEight = (page: Page) =>
  ribbon(page).evaluate((el) => {
    el.scrollTop = 480 * parseFloat(el.querySelector<HTMLElement>(".body")!.style.getPropertyValue("--px-per-min") || "1");
  });

const nextFrame = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));

/** Presses at `start`, drags by (`dx`, `dy`) in 40 moves, a frame each, and lets go: what the moves cost, and what the drop did. */
async function drag(page: Page, start: { x: number; y: number }, dx: number, dy: number, begun: () => Promise<unknown>) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y + 8, { steps: 2 });
  await begun();
  const moves = await countWork(page, async () => {
    for (let i = 1; i <= 40; i++) {
      await page.mouse.move(start.x + (dx * i) / 40, start.y + 8 + ((dy - 8) * i) / 40);
      await nextFrame(page);
    }
  });
  const drop = await countWork(page, () => page.mouse.up().then(() => atRest(page)));
  return { moves, drop };
}

/** Where a press reaches a card with room to drag it: the cards in view by day and hour (the order of the days in the DOM follows the jumps made). */
const pressable = (page: Page) =>
  ribbon(page).evaluate((el) => {
    const view = el.getBoundingClientRect();
    return [...el.querySelectorAll<HTMLElement>(".card:not(.virtual) button[data-task-id]")].flatMap((c) => {
      const r = c.getBoundingClientRect();
      const [x, y] = [r.right - 8, r.top + r.height / 2];
      const inView = r.left > view.left + 80 && x < view.right - 300 && r.top > view.top + 150 && y < view.bottom - 200;
      return inView && document.elementFromPoint(x, y)?.closest("[data-task-id]") === c ? [{ id: c.dataset.taskId!, x, y }] : [];
    }).sort((a, b) => a.x - b.x || a.y - b.y);
  });

test.describe("the calendar, 500 tasks and 50 series in the week", () => {
  let page: Page;
  let workspaceId: string;
  let week: string;
  let tasks: Array<{ id: string } & TimedSlot>;

  test.beforeEach(async ({ browser }) => {
    ({ page, workspaceId, week, tasks } = await loadedWeek(browser));
  });
  test.afterEach(() => page.context().close());

  const cardAt = (id: string) => calendar(page).locator(".card").filter({ has: page.locator(`button[data-task-id="${id}"]`) });
  const weekShown = () => expect.poll(() => leftDate(page)).toBe(week);

  test("a scroll and the jumps", async () => {
    await hold(page, "scroll 30 days", () => scrollDays(page, 30, 60), () => pressKeys(page, ["t"]).then(weekShown));
    await hold(page, "next week", async () => {
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => leftDate(page)).toBe(addDays(week, 7));
      await still(page);
    }, () => pressKeys(page, ["t"]).then(weekShown));
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
    await expect.poll(() => leftDate(page)).toBe(addDays(week, 35));
    await hold(page, "today from 5 weeks away", async () => {
      await page.keyboard.press("t");
      await weekShown();
      await still(page);
    }, async () => {
      for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
      await expect.poll(() => leftDate(page)).toBe(addDays(week, 35));
    });
    await pressKeys(page, ["t"]);
    await weekShown();
  });

  test("a task moved by another device, and by the keys", async () => {
    const t = tasks.find((x) => x.minute > 540 && x.minute < 700)!;
    const at = (minute: number) => async () => {
      await moveTimedTask(page, workspaceId, t.id, { ...t, minute });
      await expect(cardAt(t.id)).toHaveCSS("--start-min", String(minute));
    };
    await hold(page, "a delta moving one card", at(t.minute + 60), at(t.minute));
    await cardAt(t.id).locator("button[data-task-id]").focus();
    await hold(page, "shift+down on the selected card", () => page.keyboard.press("Shift+ArrowDown"), () => page.keyboard.press("Shift+ArrowUp"));
    await hold(page, "j in the calendar", () => page.keyboard.press("j"), () => page.keyboard.press("k"));
    await blur(page);
  });

  test("a card dragged and dropped, and ten of them", async () => {
    const mod = await modKey(page);
    const ghost = () => expect(calendar(page).locator(".overlay .ghost, [data-group-ghost] .box").first()).toBeVisible();
    for (const n of [1, 10]) {
      await atEight(page);
      await atRest(page);
      const name = n === 1 ? "a card" : "ten cards";
      const cards = await pressable(page);
      expect(cards.length).toBeGreaterThanOrEqual(n);
      if (n > 1) {
        await blur(page);
        await page.keyboard.press("Escape");
        for (const c of cards.slice(0, n)) await modClick(page, cardAt(c.id).locator("button[data-task-id]"));
        await expect.poll(() => selectedCount(page)).toBe(n);
      }
      const { moves, drop } = await drag(page, cards[0]!, 200, 90, ghost);
      expect(moves.writes, "a drag writes nothing").toBe(0);
      expectWithin(`${name} dragged, 40 moves`, moves);
      expect(drop.writes, "the drop writes").toBeGreaterThan(0);
      expectWithin(`${name} dropped`, drop);
      await page.keyboard.press(`${mod}+z`);
      await atRest(page);
    }
    await page.keyboard.press("Escape");
  });

  test("a card resized by its bottom edge", async () => {
    await atEight(page);
    const c = (await pressable(page))[0]!;
    const box = (await cardAt(c.id).boundingBox())!;
    const edge = { x: c.x, y: box.y + box.height - 2 };
    const { moves, drop } = await drag(page, edge, 0, 90, () => expect(calendar(page).locator(".overlay .ghost")).toHaveCount(1));
    expectWithin("a card resized, 40 moves", moves);
    expectWithin("a resize dropped", drop);
    await page.keyboard.press(`${await modKey(page)}+z`);
    await atRest(page);
  });

  test("a card held in the corner, and a day selected by its label", async () => {
    // Both auto-scroll zones at once: the days that scroll in are new, the cards on screen are not touched. How far it
    // scrolls follows the clock, so only what must not change is held.
    await atEight(page);
    const start = (await pressable(page))[0]!;
    const view = (await ribbon(page).boundingBox())!;
    const corner = { x: view.x + view.width - 20, y: view.y + view.height - 20 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(corner.x, corner.y, { steps: 10 });
    const from = await ribbon(page).evaluate((el) => el.scrollLeft);
    const { touched, writes } = await countWork(page, async () => {
      for (let i = 0; i < 40; i++) {
        await page.mouse.move(corner.x - (i % 2), corner.y);
        await nextFrame(page);
      }
    });
    expect(await ribbon(page).evaluate((el) => el.scrollLeft), "it scrolled").toBeGreaterThan(from);
    expectWithin("a card held in the corner", { touched, writes });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await pressKeys(page, ["t"]);
    await weekShown();
    await atRest(page);

    const label = calendar(page).locator(`.date-cell[data-date="${addDays(week, 2)}"] .date-label`);
    await hold(page, "a day selected by its label", async () => {
      await label.click();
      await expect.poll(() => selectedCount(page)).toBeGreaterThan(70);
    }, () => page.keyboard.press("Escape"));
  });

  test("a series completed, and the editor", async () => {
    const undo = async () => page.keyboard.press(`${await modKey(page)}+z`);
    const series = calendar(page).locator(".card:not(.virtual) button[data-occurrence]").first();
    await series.focus();
    await hold(page, "x on a series", () => page.keyboard.press("x"), undo);
    const id = (await pressable(page))[0]!.id;
    const editor = compactEditor(page);
    const open = async () => {
      await cardAt(id).locator("button[data-task-id]").click();
      await expect(editor.getByRole("textbox", { name: "Task title" })).toBeVisible();
    };
    const close = async () => {
      await page.keyboard.press("Escape");
      await expect(editor).toHaveCount(0);
    };
    await hold(page, "open the editor", open, close);
    await open();
    const body = editor.locator('[contenteditable="true"]');
    await body.click();
    await page.keyboard.insertText("A long description. ".repeat(500));
    await synced(page);
    await hold(page, "a letter in a 10 KB description", () => page.keyboard.type("a"));
    await close();
    await hold(page, "open the editor, a 10 KB description", open, close);

    await open();
    const panel = await openDatePanel(page);
    const chip = panel.getByRole("button", { name: /^Remove reminder/ });
    await hold(page, "a reminder added", async () => {
      await panel.getByRole("button", { name: "+ Add reminder" }).click();
      await page.getByRole("menuitem", { name: /^15 min before$/ }).click();
      await expect(chip).toHaveCount(1);
    }, async () => {
      await chip.click();
      await expect(chip).toHaveCount(0);
    });
    await page.keyboard.press("Escape");
    await close();
  });

  test("the sidebar's width dragged", async () => {
    const width = async (by: number) => {
      const edge = (await page.getByRole("separator", { name: /sidebar/i }).first().boundingBox())!;
      await page.mouse.move(edge.x + edge.width / 2, 500);
      await page.mouse.down();
      for (let i = 1; i <= 10; i++) {
        await page.mouse.move(edge.x + edge.width / 2 + (by * i) / 10, 500);
        await nextFrame(page);
      }
      await page.mouse.up();
    };
    await hold(page, "the sidebar 80 px wider, 10 moves", () => width(-80), () => width(80));
  });

  test("the first paint of the week", async () => {
    await hold(page, "first paint", async () => {
      await page.reload();
      await expect(calendar(page).locator(".card:not(.virtual)")).toHaveCount(550, { timeout: 30_000 });
      await still(page);
    });
  });

  test("a zoom", async () => {
    await hold(page, "zoom", () => zoom(page));
  });
});

test("the calendar with the night hidden: a zoom and a scroll", async ({ browser }) => {
  const { page, week } = await loadedWeek(browser);
  await page.keyboard.press(`${await modKey(page)}+k`);
  const palette = page.locator('[data-overlay="palette"]');
  await palette.getByRole("combobox", { name: "Search or run a command" }).fill("Hide night hours");
  await palette.getByRole("option", { name: /^Hide night hours/ }).click();
  await expect(calendar(page).locator("[data-night-strip]")).toHaveCount(2);
  await blur(page);
  await hold(page, "zoom, the night hidden", () => zoom(page));
  await hold(page, "scroll 30 days, the night hidden", () => scrollDays(page, 30, 60), async () => {
    await pressKeys(page, ["t"]);
    await expect.poll(() => leftDate(page)).toBe(week);
  });
  await page.context().close();
});

test.describe("the sidebar, 10 000 tasks", () => {
  let page: Page;
  let workspaceId: string;

  test.beforeEach(async ({ browser }) => {
    test.setTimeout(120_000);
    const account = await createAccount();
    workspaceId = account.workspaceId;
    await devSeedTasks(account, 10_000, { backlog: 0.2, cover: WORK_COVER });
    page = await openAccountPage(browser, account, { context: { viewport: VIEWPORT, reducedMotion: "reduce" }, beforeGoto: async (ctx) => void (await routeUnsplashImages(ctx)) });
    await synced(page);
    await expect(sidebar(page).locator("[data-task-id]").first()).toBeVisible();
    await blur(page);
  });
  test.afterEach(() => page.context().close());

  test("the selection, a completion and the backlog", async () => {
    const undo = async () => page.keyboard.press(`${await modKey(page)}+z`);
    await pressKeys(page, ["j", "j", "j"]);
    await expect(selectedRow(page)).toHaveCount(1);
    await hold(page, "j", () => page.keyboard.press("j"), () => page.keyboard.press("k"));
    await hold(page, "x", () => page.keyboard.press("x"), undo);
    await hold(page, "b", () => page.keyboard.press("b"), undo);
    await hold(page, "g b", async () => {
      await pressKeys(page, ["g", "b"]);
      await expect(backlogPanel(page).locator("[data-task-id]").first()).toBeVisible();
    }, async () => {
      await pressKeys(page, ["g", "b"]);
      await expect(backlogPanel(page)).toHaveCount(0);
      await blur(page);
    });
    const rows = sidebar(page).locator("[data-task-id]");
    await rows.nth(2).click();
    await hold(page, "shift-click, 10 rows", () => rows.nth(12).click({ modifiers: ["Shift"] }), () => rows.nth(2).click());
  });

  test("a row dragged, and the trash", async () => {
    const row = (await sidebar(page).locator("[data-task-id]").nth(3).boundingBox())!;
    const { moves, drop } = await drag(page, { x: row.x + 100, y: row.y + row.height / 2 }, 0, 200, () => expect(sidebar(page).locator(".list")).toHaveAttribute("data-drop", /ok|none/));
    expect(moves.writes, "a drag writes nothing").toBe(0);
    expectWithin("a row dragged, 40 moves", moves);
    expect(drop.writes, "the drop writes").toBeGreaterThan(0);
    expectWithin("a row dropped", drop);
    await atRest(page);
    await seedTrash(page, workspaceId, 60);
    await atRest(page);
    await blur(page);
    const toggle = (shown: number) => async () => {
      await pressKeys(page, ["g", "t"]);
      await expect(trashPanel(page).getByRole("listitem")).toHaveCount(shown);
      await blur(page);
    };
    await hold(page, "g t, 60 entries", toggle(60), toggle(0));

    // A list of 100 tasks, deleted whole by another device: restored, then the whole trash emptied.
    const { listId } = await seedList(page, workspaceId, "Big", 100);
    await trashThroughServer(page, workspaceId, [{ kind: "list", id: listId }]);
    await toggle(61)();
    const big = trashEntry(page, "List “Big”");
    const restore = await countWork(page, async () => {
      await big.getByRole("button", { name: /^Restore / }).click();
      await expect(big).toHaveCount(0);
      await atRest(page);
    });
    expectWithin("a list of 100 tasks restored", restore);
    const empty = await countWork(page, async () => {
      await trashPanel(page).getByRole("button", { name: "Empty trash", exact: true }).click();
      await page.getByRole("dialog", { name: "Empty the trash?" }).getByRole("button", { name: "Empty trash" }).click();
      await expect(trashPanel(page).getByText("Trash is empty")).toBeVisible();
      await atRest(page);
    });
    expectWithin("the trash emptied, 60 entries", empty);
    await toggle(0)();
  });

  test("the palette and the search", async () => {
    const mod = await modKey(page);
    const palette = page.locator('[data-overlay="palette"]');
    await blur(page);
    await page.keyboard.press("Escape"); // no selection: its commands would be listed too
    await expect(selectedRow(page)).toHaveCount(0);
    const open = async () => {
      await page.keyboard.press(`${mod}+k`);
      await expect(palette).toBeVisible();
    };
    const close = async () => {
      await page.keyboard.press("Escape");
      await expect(palette).toHaveCount(0);
    };
    await hold(page, "open the palette", open, close);
    await open();
    await hold(page, "a letter in the palette", () => page.keyboard.press("g"), () => page.keyboard.press("Backspace"));
    await close();
    const field = sidebar(page).getByRole("searchbox");
    await page.keyboard.press(`${mod}+f`);
    await expect(field).toBeFocused();
    await hold(page, "a search", async () => {
      await page.keyboard.type("re");
      await expect(sidebar(page).locator("[data-task-id] mark").first()).toBeVisible();
    }, async () => {
      await field.fill("");
      await expect(sidebar(page).locator("mark")).toHaveCount(0);
    });
  });
});

test("a search with 5 000 archived tasks", async ({ browser }) => {
  const account = await createAccount("default");
  await devSeedTasks(account, 10_000, { tags: 20, done: 0.5 });
  expect(ageDone(account.workspaceId, 100)).toBe(5_000); // out of the 90 days a device holds at once
  const page = await openAccountPage(browser, account, { context: { viewport: VIEWPORT, reducedMotion: "reduce" } });
  await synced(page);
  await blur(page);
  const mod = await modKey(page);
  const field = sidebar(page).getByRole("searchbox", { name: "Search tasks" });
  await hold(page, "focus the search", async () => {
    await page.keyboard.press(`${mod}+f`);
    await expect(field).toBeFocused();
  }, () => blur(page));
  const completed = sidebar(page).getByRole("button", { name: /^Completed \(/ });
  await field.fill("budget");
  // The archive's index is read in the background, so its tasks join the answer later; "Completed" comes after the open rows.
  const results = sidebar(page).locator(".results .scroller");
  await expect(async () => {
    await results.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(completed).toHaveText(/\(\d{3}/, { timeout: 500 });
  }).toPass({ timeout: 30_000 });
  await results.evaluate((el) => (el.scrollTop = parseFloat(el.querySelector<HTMLElement>("[data-key=toggle]")!.style.top)));
  await hold(page, "the archived results opened", async () => {
    await completed.click();
    await expect(completed).toHaveAttribute("aria-expanded", "true");
  }, async () => {
    await completed.click();
    await expect(completed).toHaveAttribute("aria-expanded", "false");
  });
  await page.context().close();
});
