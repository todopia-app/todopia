import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { ListKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, isApplePlatform } from "../../commands";
import { createSearch, type Search, type SearchLimits, type SearchQuery, type SearchResult } from "../../search";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { list, task } from "../../../../test/sync-fixtures";
import Palette from "./Palette.svelte";
import { RECENT_KEY, readRecent } from "./recent";

// The `⌘K` palette (spec M4a §5): sections Commands → Lists → Tasks, task rows from the worker
// appended without moving the rows above, stale answers dropped, keys, hover, recent history,
// `aria-activedescendant`, and a chosen command run after the dialog gave focus back.

const mod = isApplePlatform() ? "Meta" : "Control";

/** A search whose answers the test sends: each `query` waits for `answer(i, open, done)`. */
function fakeSearch() {
  const calls: Array<{ q: SearchQuery; limits: SearchLimits; resolve: (r: SearchResult) => void }> = [];
  const search: Search = {
    query: (q, limits) => new Promise((resolve) => calls.push({ q, limits, resolve })),
    archiveIndexed: true,
    dispose() {},
  };
  const hit = (id: string) => ({ id, score: 1, terms: [], inTitle: true });
  return {
    search,
    calls,
    answer: (i: number, open: string[], done: string[] = []) =>
      calls[i]!.resolve({ open: open.map(hit), done: done.map(hit), openTotal: open.length, doneTotal: done.length }),
  };
}

async function setup(o: { recent?: unknown; set?: boolean } = {}) {
  if (o.recent !== undefined) localStorage.setItem(RECENT_KEY, JSON.stringify(o.recent));
  const engine = fakeEngine({
    reactive: true,
    lists: [
      list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" }),
      list("w", { name: "Work", color: "blue", sortKey: "b" }),
    ],
    tasks: [
      task("t1", { title: "Invoice the client", listId: "w", sortKey: "a", status: TaskStatus.TODO }),
      task("t2", { title: "Inspect the boiler", listId: "inbox", sortKey: "b", status: TaskStatus.TODO }),
      task("t3", { title: "Insurance", listId: "inbox", sortKey: "c", status: TaskStatus.DONE }),
    ],
  });
  const ctx = fakeContext(engine, { inboxId: () => "inbox" });
  if (o.set) {
    const items = [{ id: "t1", surface: "sidebar" as const, key: "t:t1" }, { id: "t2", surface: "sidebar" as const, key: "t:t2" }];
    ctx.ui.setSelection({ ...items[1]!, items });
  }
  ctx.ui.showOverlay("palette");
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const s = fakeSearch();
  const onclose = vi.fn();
  const onshortcuts = vi.fn();
  const screen = await render(Palette, { props: { commands, engine, search: s.search, onclose, onshortcuts } });
  return { engine, ctx, commands, run, onclose, onshortcuts, screen, ...s };
}

const input = () => document.querySelector<HTMLInputElement>('[data-overlay="palette"] input')!;
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const titles = () => options().map((o) => o.querySelector(".title")!.textContent);
const headers = () => [...document.querySelectorAll<HTMLElement>('[data-overlay="palette"] .header')].map((h) => h.textContent);
const active = () => document.getElementById(input().getAttribute("aria-activedescendant") ?? "");

beforeEach(async () => {
  await page.viewport(1280, 800);
  localStorage.removeItem(RECENT_KEY);
});
afterEach(() => localStorage.removeItem(RECENT_KEY));

describe("Palette", () => {
  it("opens with an empty field holding focus, the commands in registry order and no lists", async () => {
    const s = await setup();
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe("");
    expect(input().getAttribute("placeholder")).toBe("Search or run a command");
    expect(document.querySelector('[data-overlay="palette"]')!.getAttribute("aria-modal")).toBe("true");
    expect(headers()).toEqual(["Tasks", "Navigation", "Calendar", "Goals", "Sidebar", "General", "Settings"]);
    // `app.palette` is the open overlay: unavailable, so not offered; search-only variants stay out of the empty list
    expect(titles()).not.toContain("Command palette");
    expect(titles()).not.toContain("2 days view");
    expect(titles()).not.toContain("Week starts on Monday");
    const ids = s.commands.ids();
    const shown = titles();
    expect(shown.indexOf("New task")).toBeLessThan(shown.indexOf("Go to Inbox"));
    expect(shown.indexOf("Go to Inbox")).toBeLessThan(shown.indexOf("Keyboard shortcuts"));
    expect(ids.indexOf("app.shortcuts")).toBeLessThan(ids.indexOf("nav.inbox"));
    expect(s.calls).toHaveLength(0);
  });

  it("offers Clear selection over a multi-set although the palette is the open overlay (multi-selection R12)", async () => {
    await setup({ set: true });
    expect(titles()).toContain("Clear selection");
    const row = options().find((o) => o.querySelector(".title")!.textContent === "Clear selection")!;
    expect(row.textContent).toContain("Esc");
  });

  it("does not offer Clear selection without a multi-set", async () => {
    await setup();
    expect(titles()).not.toContain("Clear selection");
  });

  it("an empty query shows the valid recent items first, under Recent", async () => {
    await setup({ recent: [{ type: "list", id: "w" }, { type: "command", id: "app.undo" }, { type: "task", id: "t2" }] });
    expect(headers()).toEqual(["Recent", "Tasks", "Navigation", "Calendar", "Goals", "Sidebar", "General", "Settings"]);
    // app.undo has nothing to undo: not valid now
    expect(titles().slice(0, 2)).toEqual(["Work", "Inspect the boiler"]);
  });

  it("sections in order Commands, Lists, Tasks; task rows are appended without moving the rows above", async () => {
    const s = await setup();
    await userEvent.type(input(), "in");
    expect(headers()).toEqual(["Commands", "Lists"]);
    expect(titles()).toContain("Inbox");
    const before = options().map((o) => [o.id, o.getBoundingClientRect().top]);
    expect(s.calls.at(-1)!.q).toEqual({ text: "in" });
    expect(s.calls.at(-1)!.limits).toEqual({ open: 20, done: 20, total: 20 });
    s.answer(s.calls.length - 1, ["t1", "t2"], ["t3"]);
    await expect.poll(() => headers()).toEqual(["Commands", "Lists", "Tasks"]);
    const after = options().map((o) => [o.id, o.getBoundingClientRect().top]);
    expect(after.slice(0, before.length)).toEqual(before);
    // open tasks first, the worker's order within; the done one last
    expect(titles().slice(before.length)).toEqual(["Invoice the client", "Inspect the boiler", "Insurance"]);
    const t1 = options()[before.length]!;
    expect(t1.textContent).toContain("Work");
  });

  it("marks a backlog task's row Backlog before its context (M5a A17)", async () => {
    const s = await setup();
    s.engine.tasks.set("b1", task("b1", { title: "Invent a game", listId: "w", status: TaskStatus.BACKLOG }));
    await userEvent.type(input(), "inv");
    s.answer(s.calls.length - 1, ["b1", "t1"], []);
    await expect.poll(() => headers()).toContain("Tasks");
    const row = (title: string) => options().find((o) => o.querySelector(".title")!.textContent === title)!;
    expect(row("Invent a game").querySelector(".backlog")?.textContent).toBe("Backlog");
    const mark = row("Invent a game").querySelector(".backlog")!;
    expect(mark.nextElementSibling?.matches(".context")).toBe(true);
    expect(mark.nextElementSibling?.textContent).toBe("Work");
    expect(row("Invoice the client").querySelector(".backlog")).toBeNull();
  });

  it("a note result shows the note mark in the checkbox's place, and is listed with the open tasks (notes spec §5.2)", async () => {
    const s = await setup();
    s.engine.tasks.set("n1", task("n1", { title: "Invention notes", listId: "w", status: TaskStatus.NOTE }));
    await userEvent.type(input(), "inv");
    s.answer(s.calls.length - 1, ["t1", "n1"], ["t3"]);
    await expect.poll(() => headers()).toContain("Tasks");
    const row = (title: string) => options().find((o) => o.querySelector(".title")!.textContent === title)!;
    const note = row("Invention notes");
    expect(note.querySelector('[role="img"][aria-label="Note"]')).not.toBeNull();
    expect(note.querySelector(".check")).toBeNull();
    expect(row("Invoice the client").querySelector(".check")).not.toBeNull();
    expect(row("Invoice the client").querySelector('[aria-label="Note"]')).toBeNull();
    // open before done; a note is never in the done tail
    const order = options().map((o) => o.querySelector(".title")?.textContent);
    expect(order.indexOf("Invention notes")).toBeLessThan(order.indexOf("Insurance"));
    expect(note.querySelector(".title")!.classList.contains("done")).toBe(false);
  });

  it("a won't-do result is in the done tail with the ✕ in its box, its title muted as a done one (Won't do 2026-11-22)", async () => {
    const s = await setup();
    s.engine.tasks.set("w1", task("w1", { title: "Invoice old", listId: "w", status: TaskStatus.WONT_DO }));
    await userEvent.type(input(), "inv");
    s.answer(s.calls.length - 1, ["t1"], ["w1", "t3"]);
    await expect.poll(() => headers()).toContain("Tasks");
    const row = (title: string) => options().find((o) => o.querySelector(".title")!.textContent === title)!;
    const check = row("Invoice old").querySelector<HTMLElement>(".check")!;
    expect(check.dataset.mark).toBe("cross");
    expect(row("Invoice old").querySelector(".title")!.classList.contains("done")).toBe(true);
    expect(row("Insurance").querySelector<HTMLElement>(".check")!.dataset.mark).toBe("check");
    const order = options().map((o) => o.querySelector(".title")?.textContent);
    expect(order.indexOf("Invoice the client")).toBeLessThan(order.indexOf("Invoice old"));
  });

  it("task rows: open then done, 20 in total", async () => {
    const s = await setup();
    for (let i = 0; i < 15; i++) {
      s.engine.tasks.set(`o${i}`, task(`o${i}`, { title: `Open ${i}`, listId: "inbox", status: TaskStatus.TODO }));
      s.engine.tasks.set(`d${i}`, task(`d${i}`, { title: `Done ${i}`, listId: "inbox", status: TaskStatus.DONE }));
    }
    await userEvent.type(input(), "zz");
    const ids = (p: string) => Array.from({ length: 15 }, (_, i) => `${p}${i}`);
    s.answer(s.calls.length - 1, ids("o"), ids("d"));
    await expect.poll(() => headers()).toContain("Tasks");
    const shown = titles().filter((t) => /^(Open|Done) /.test(t ?? ""));
    expect(shown).toHaveLength(20);
    expect(shown.slice(13, 17)).toEqual(["Open 13", "Open 14", "Done 0", "Done 1"]);
  });

  it("finds an archived task: the search admits it, so its row is there", async () => {
    const engine = fakeEngine({
      reactive: true,
      lists: [list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" })],
      archive: { tasks: [task("old", { title: "Groom the dog", listId: "inbox", status: TaskStatus.DONE, completedAt: timestampFromMs(1000) })] },
    });
    const search = createSearch(engine, { idle: (cb) => void setTimeout(cb, 0) });
    try {
      // indexed (counted) but not admitted: no done hit asked
      await expect.poll(async () => (await search.query({ text: "groom" }, { open: 0, done: 0 })).doneTotal).toBe(1);
      expect(engine.tasks.has("old")).toBe(false);
      const ctx = fakeContext(engine, { inboxId: () => "inbox" });
      ctx.ui.showOverlay("palette");
      const commands = createCommands(ctx, createRegistry(commandDefs));
      await render(Palette, { props: { commands, engine, search, onclose: () => {}, onshortcuts: () => {} } });
      await userEvent.type(input(), "groom");
      await expect.poll(() => titles()).toContain("Groom the dog");
      expect(engine.admits).toEqual([["old"]]);
    } finally {
      search.dispose();
    }
  });

  it("the matched letters are bold", async () => {
    await setup();
    await userEvent.type(input(), "inb");
    const inbox = options().find((o) => o.querySelector(".title")!.textContent === "Inbox")!;
    expect([...inbox.querySelectorAll(".title b")].map((b) => b.textContent)).toEqual(["Inb"]);
  });

  it("keeps the previous task rows until the new answer, and drops a stale answer", async () => {
    const s = await setup();
    await userEvent.type(input(), "i");
    const first = s.calls.length - 1;
    s.answer(first, ["t1"]);
    await expect.poll(() => titles()).toContain("Invoice the client");
    await userEvent.type(input(), "n");
    const second = s.calls.length - 1;
    await userEvent.type(input(), "s");
    const third = s.calls.length - 1;
    expect(titles()).toContain("Invoice the client");
    s.answer(third, [], ["t3"]);
    await expect.poll(() => titles()).toContain("Insurance");
    // the answer to "in" arrives after the one to "ins": dropped
    s.answer(second, ["t2"]);
    await new Promise((r) => setTimeout(r, 20));
    expect(titles()).not.toContain("Inspect the boiler");
    expect(titles()).not.toContain("Invoice the client");
  });

  it("clearing the query drops the task rows and ignores a late answer", async () => {
    const s = await setup();
    await userEvent.type(input(), "i");
    await userEvent.clear(input());
    s.answer(s.calls.length - 1, ["t1"]);
    await new Promise((r) => setTimeout(r, 20));
    expect(headers()).toEqual(["Tasks", "Navigation", "Calendar", "Goals", "Sidebar", "General", "Settings"]);
  });

  it("arrows move the active row across sections and wrap; aria-activedescendant follows", async () => {
    const s = await setup();
    await userEvent.type(input(), "in");
    s.answer(s.calls.length - 1, ["t1"]);
    await expect.poll(() => headers()).toEqual(["Commands", "Lists", "Tasks"]);
    const n = options().length;
    expect(active()).toBe(options()[0]);
    expect(options()[0]!.getAttribute("aria-selected")).toBe("true");
    await userEvent.keyboard("{ArrowUp}");
    expect(active()).toBe(options()[n - 1]);
    expect(active()!.querySelector(".title")!.textContent).toBe("Invoice the client");
    await userEvent.keyboard("{ArrowDown}");
    expect(active()).toBe(options()[0]);
    await userEvent.keyboard("{End}");
    expect(active()).toBe(options()[n - 1]);
    await userEvent.keyboard("{Home}");
    expect(active()).toBe(options()[0]);
    for (let i = 0; i < n - 2; i++) await userEvent.keyboard("{ArrowDown}");
    expect(active()!.querySelector(".title")!.textContent).toBe("Inbox");
    expect(document.activeElement).toBe(input());
  });

  it("hover moves the active row", async () => {
    await setup();
    await userEvent.hover(options()[3]!);
    expect(active()).toBe(options()[3]);
  });

  it("Enter chooses the active row: records it, closes, then runs the command", async () => {
    const s = await setup();
    await userEvent.type(input(), "week view");
    expect(active()!.querySelector(".title")!.textContent).toBe("Week view");
    // The variant row shows the key binding that runs it (ADR 0015, A24).
    expect(active()!.querySelector(".hint")!.textContent).toBe("W");
    await userEvent.keyboard("{Enter}");
    expect(s.onclose).toHaveBeenCalledOnce();
    await expect.poll(() => s.run.mock.calls.at(-1)).toEqual(["calendar.view", { view: "week" }]);
    expect(s.ctx.calendar.view).toBe("week");
    expect(readRecent(localStorage)).toEqual([{ type: "command", id: "calendar.view", args: { view: "week" } }]);
  });

  it("a click chooses a row; a list row reveals the list, a task row opens the task", async () => {
    const s = await setup();
    await userEvent.type(input(), "work");
    await userEvent.click(options().find((o) => o.querySelector(".title")!.textContent === "Work")!);
    await expect.poll(() => s.run.mock.calls.at(-1)).toEqual(["list.reveal", { id: "w" }]);
    expect(readRecent(localStorage)[0]).toEqual({ type: "list", id: "w" });

    await s.screen.unmount();
    const t = await setup();
    await userEvent.type(input(), "invoice");
    t.answer(t.calls.length - 1, ["t1"]);
    await expect.poll(() => titles()).toContain("Invoice the client");
    await userEvent.click(options().find((o) => o.querySelector(".title")!.textContent === "Invoice the client")!);
    await expect.poll(() => t.run.mock.calls.at(-1)).toEqual(["task.open", { id: "t1" }]);
    expect(readRecent(localStorage)[0]).toEqual({ type: "task", id: "t1" });
  });

  it("a command variant keeps its arguments, in the run and in recent", async () => {
    const s = await setup();
    // (`calendar.view {view: "days"}` is "3 days view" with the default N, so take another N)
    await userEvent.type(input(), "5 da");
    expect(active()!.querySelector(".title")!.textContent).toBe("5 days view");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => s.run.mock.calls.at(-1)).toEqual(["calendar.setDays", { n: 5 }]);
    expect(readRecent(localStorage)[0]).toEqual({ type: "command", id: "calendar.setDays", args: { n: 5 } });
  });

  it("Esc and ⌘K close it and reach nothing behind", async () => {
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    try {
      const s = await setup();
      await userEvent.keyboard("{Escape}");
      expect(s.onclose).toHaveBeenCalledTimes(1);
      await userEvent.keyboard(`{${mod}>}k{/${mod}}`);
      expect(s.onclose).toHaveBeenCalledTimes(2);
      const reached = behind.mock.calls.map((c) => (c[0] as KeyboardEvent).key);
      expect(reached).not.toContain("Escape");
      expect(reached).not.toContain("k");
      expect(s.run).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", behind);
    }
  });

  it("⌘K closes it in the Russian layout too (key л on KeyK)", async () => {
    const s = await setup();
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "л", code: "KeyK", metaKey: mod === "Meta", ctrlKey: mod === "Control", bubbles: true, cancelable: true }));
    expect(s.onclose).toHaveBeenCalledOnce();
  });

  it("choosing runs the command after the dialog has given focus back to the opener", async () => {
    const opener = document.createElement("button");
    opener.textContent = "opener";
    document.body.append(opener);
    opener.focus();
    try {
      let focusAtRun: Element | null = null;
      const engine = fakeEngine({ reactive: true, lists: [list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" })] });
      const ctx = fakeContext(engine, { inboxId: () => "inbox" });
      ctx.ui.showOverlay("palette");
      const commands = createCommands(ctx, createRegistry(commandDefs));
      const real = commands.run.bind(commands);
      vi.spyOn(commands, "run").mockImplementation(((...a: Parameters<typeof real>) => {
        focusAtRun = document.activeElement;
        return real(...a);
      }) as typeof real);
      const screen = await render(Palette, {
        props: { commands, engine, search: fakeSearch().search, onclose: () => void screen.unmount(), onshortcuts: () => {} },
      });
      expect(document.activeElement).toBe(input());
      await userEvent.type(input(), "week view");
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => focusAtRun).toBe(opener);
      expect(document.querySelector('[data-overlay="palette"]')).toBeNull();
    } finally {
      opener.remove();
    }
  });

  it("the footer opens the shortcut sheet", async () => {
    const s = await setup();
    await userEvent.click(page.getByRole("button", { name: /Keyboard shortcuts/ }));
    expect(s.onshortcuts).toHaveBeenCalledOnce();
  });

  it("a press outside the rows (a section header, the list's padding, No results) keeps focus in the field", async () => {
    await setup();
    await userEvent.click(document.querySelector<HTMLElement>('[data-overlay="palette"] .header')!);
    expect(document.activeElement).toBe(input());
    await userEvent.keyboard("{ArrowDown}");
    expect(active()).toBe(options()[1]);
    await userEvent.type(input(), "zzzzqqq");
    await userEvent.click(document.querySelector<HTMLElement>('[data-overlay="palette"] .empty')!);
    expect(document.activeElement).toBe(input());
  });

  it("has a Close button on a narrow screen; it closes the palette", async () => {
    await page.viewport(375, 812);
    const s = await setup();
    const close = page.getByRole("button", { name: "Close" });
    await expect.element(close).toBeVisible();
    expect(document.activeElement).toBe(input());
    await userEvent.click(close);
    expect(s.onclose).toHaveBeenCalledOnce();
  });

  it("shows no Close button with a fine pointer on a wide screen (Esc and ⌘K close it)", async () => {
    await setup();
    await expect.element(page.getByRole("button", { name: "Close" })).not.toBeInTheDocument();
  });

  it("is a full-screen sheet below 768 px", async () => {
    await page.viewport(375, 812);
    await setup();
    const r = document.querySelector('[data-overlay="palette"]')!.getBoundingClientRect();
    expect([r.left, r.top, r.width, r.height]).toEqual([0, 0, 375, 812]);
  });
});
