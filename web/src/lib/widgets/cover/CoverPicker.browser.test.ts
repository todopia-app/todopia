import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { ListKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry } from "../../commands";
import type { Photo, PhotoError, PhotoResult, PhotosClient } from "../../sync/photos";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { cover, covered, list, task } from "../../../../test/sync-fixtures";
import CoverPicker from "./CoverPicker.svelte";
import EditorCover from "./EditorCover.svelte";

// The cover picker (task cover spec §5.1, §8.2, A18–A22) over a fake photos client: no test reaches
// the proxy, let alone Unsplash. The tile images are local paths that need not exist (the colour paints).

const UTM = "utm_source=todopia&utm_medium=referral";

function photo(i: number, over: Partial<Photo> = {}): Photo {
  return {
    id: `p${i}`,
    raw: `/fixtures/p${i}.jpg?ixid=x${i}`,
    color: "#336699",
    width: 300,
    height: 200,
    alt: `Alt ${i}`,
    authorName: `Author ${i}`,
    authorUsername: `author${i}`,
    downloadLocation: `https://api.unsplash.com/photos/p${i}/download?ixid=x${i}`,
    ...over,
  };
}

const pageOf = (q: string, page: number, n = 30) => Array.from({ length: n }, (_, i) => photo(page * 100 + i, { alt: `${q || "editorial"} ${page}.${i}` }));

type Search = { q: string; page: number; signal?: AbortSignal; resolve: (r: PhotoResult<{ photos: Photo[]; totalPages: number }>) => void };

/** A fake client: `auto` answers every search with a full page (`totalPages`), else each waits for `resolve`. */
function fakePhotos(o: { auto?: boolean; totalPages?: number; perPage?: number; use?: () => PhotoResult<void> } = {}) {
  const searches: Search[] = [];
  const uses: { id: string; downloadLocation: string }[] = [];
  const client: PhotosClient = {
    search: (q, page, signal) =>
      new Promise((resolve) => {
        const s: Search = { q, page, signal, resolve };
        searches.push(s);
        if (o.auto ?? true) resolve({ ok: true, value: { photos: pageOf(q, page, o.perPage), totalPages: o.totalPages ?? 1 } });
      }),
    use: (p) => {
      uses.push({ id: p.id, downloadLocation: p.downloadLocation });
      return Promise.resolve(o.use?.() ?? { ok: true, value: undefined });
    },
  };
  return { client, searches, uses };
}

let anchorEl: HTMLElement | undefined;
function anchor(): HTMLElement {
  anchorEl = document.createElement("div");
  anchorEl.style.cssText = "position: fixed; top: 40px; left: 520px; width: 380px; height: 120px;";
  document.body.append(anchorEl);
  return anchorEl;
}

/** `title`: the task's title, which the picker opens on; empty by default, so a test opens on the editorial grid as a list does. */
async function setup(o: { photos?: ReturnType<typeof fakePhotos>; covered?: boolean; listTarget?: boolean; title?: string } = {}) {
  const engine = fakeEngine({
    reactive: true,
    lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox", ...(o.listTarget ? { cover: cover({ photoId: "p101" }) } : {}) })],
    tasks: [o.covered ? covered("t1", { title: o.title ?? "" }, { photoId: "p101" }) : task("t1", { title: o.title ?? "" })],
  });
  const commands = createCommands(fakeContext(engine, { inboxId: () => "l1" }), createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const fake = o.photos ?? fakePhotos();
  const onclose = vi.fn();
  const screen = await render(CoverPicker, { props: { target: o.listTarget ? { kind: "list" as const, list: engine.lists.get("l1")! } : { kind: "task" as const, task: engine.tasks.get("t1")! }, commands, photos: fake.client, anchor: anchor(), open: true, onclose } });
  /** The editor passes its live task: a store change re-renders the picker with it. */
  const sync = () => screen.rerender({ target: o.listTarget ? { kind: "list" as const, list: engine.lists.get("l1")! } : { kind: "task" as const, task: engine.tasks.get("t1")! } });
  return { engine, commands, run, fake, onclose, screen, sync };
}

const input = () => document.querySelector<HTMLInputElement>('input[aria-label="Search photos"]')!;
const tiles = () => [...document.querySelectorAll<HTMLButtonElement>("button.tile")];
const note = () => document.querySelector(".picker .note")?.textContent;
const missed = () => document.querySelector(".picker .missed")?.textContent;
const enter = () => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
const none: PhotoResult<{ photos: Photo[]; totalPages: number }> = { ok: true, value: { photos: [], totalPages: 0 } };

/** Sets the field's text as typing does (one `input` event). */
function type(text: string) {
  input().value = text;
  input().dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  anchorEl?.remove();
});

describe("CoverPicker", () => {
  it("opens on the editorial grid, focused on its search; tiles paint the colour, then the 200 px rendition", async () => {
    const s = await setup();
    await expect.poll(() => tiles().length).toBe(30);
    expect(s.fake.searches.map((x) => [x.q, x.page])).toEqual([["", 1]]);
    expect(document.activeElement).toBe(input());
    const t = tiles()[0]!;
    expect(getComputedStyle(t).backgroundColor).toBe("rgb(51, 102, 153)");
    expect(t.querySelector("img")!.getAttribute("src")).toBe("/fixtures/p100.jpg?ixid=x100&w=200&q=60&auto=format");
    expect(t.getAttribute("aria-label")).toBe("Photo by Author 100: editorial 1.0");
    // One tab stop for the grid.
    expect(tiles().filter((b) => b.tabIndex === 0)).toHaveLength(1);
    await expect.element(s.screen.getByRole("link", { name: "Photos from Unsplash" })).toHaveAttribute("href", `https://unsplash.com/?${UTM}`);
  });

  it("searches 400 ms after typing stops, not for one character, at once on Enter", async () => {
    const s = await setup();
    await expect.poll(() => tiles().length).toBe(30);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    type("s");
    type("se");
    type("sea");
    vi.advanceTimersByTime(399);
    expect(s.fake.searches).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(s.fake.searches.map((x) => x.q)).toEqual(["", "sea"]);

    type("x");
    vi.advanceTimersByTime(2000);
    expect(s.fake.searches).toHaveLength(2); // one character: nothing

    type("sky");
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(s.fake.searches.map((x) => x.q)).toEqual(["", "sea", "sky"]);
    vi.advanceTimersByTime(1000);
    expect(s.fake.searches).toHaveLength(3); // the pending timer was dropped
  });

  it("a newer search aborts the older one and a stale answer is ignored", async () => {
    const s = await setup({ photos: fakePhotos({ auto: false }) });
    s.fake.searches[0]!.resolve({ ok: true, value: { photos: pageOf("", 1, 3), totalPages: 1 } });
    await expect.poll(() => tiles().length).toBe(3);
    type("sea");
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    type("sky");
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    const [, sea, sky] = s.fake.searches;
    expect(sea!.signal!.aborted).toBe(true);
    expect(sky!.signal!.aborted).toBe(false);
    sky!.resolve({ ok: true, value: { photos: pageOf("sky", 1, 2), totalPages: 1 } });
    await expect.poll(() => tiles().length).toBe(2);
    sea!.resolve({ ok: true, value: { photos: pageOf("sea", 1, 5), totalPages: 1 } });
    await new Promise((r) => setTimeout(r, 30));
    expect(tiles().map((t) => t.getAttribute("aria-label"))).toEqual(["Photo by Author 100: sky 1.0", "Photo by Author 101: sky 1.1"]);
  });

  it("says why when a search fails, and when nothing was found", async () => {
    const cases: [PhotoError, string][] = [
      ["not_configured", "Photo search is not set up"],
      ["unavailable", "Photo search is busy, try again in a minute"],
      ["rate_limited", "Photo search is busy, try again in a minute"],
      ["network", "Photo search needs a connection"],
      ["upstream", "Photo search failed"],
    ];
    for (const [error, text] of cases) {
      const s = await setup({ photos: fakePhotos({ auto: false }) });
      s.fake.searches[0]!.resolve({ ok: false, error });
      await expect.poll(note).toBe(text);
      expect(document.querySelector('.picker [role="alert"]')).not.toBeNull();
      await s.screen.unmount();
      anchorEl?.remove();
    }
    const s = await setup({ photos: fakePhotos({ auto: false }) });
    expect(note()).toBe("Loading…");
    s.fake.searches[0]!.resolve({ ok: true, value: { photos: [], totalPages: 0 } });
    type("zzz");
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    s.fake.searches[1]!.resolve({ ok: true, value: { photos: [], totalPages: 0 } });
    await expect.poll(note).toBe("No photos for “zzz”");
  });

  it("offline, any failure reads as needing a connection", async () => {
    const s = await setup({ photos: fakePhotos({ auto: false }) });
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    try {
      s.fake.searches[0]!.resolve({ ok: false, error: "upstream" });
      await expect.poll(note).toBe("Photo search needs a connection");
    } finally {
      delete (navigator as { onLine?: boolean }).onLine;
    }
  });

  it("shows a tile's credit on hover and on focus, both links with the UTM parameters", async () => {
    await setup();
    await expect.poll(() => tiles().length).toBe(30);
    const cell = tiles()[1]!.parentElement!;
    const credit = cell.querySelector<HTMLElement>(".credit")!;
    expect(getComputedStyle(credit).opacity).toBe("0");
    await userEvent.hover(tiles()[1]!);
    await expect.poll(() => getComputedStyle(credit).opacity).toBe("1");
    const links = [...credit.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);
    expect(links).toEqual([
      ["Author 101", `https://unsplash.com/@author101?${UTM}`],
      ["Unsplash", `https://unsplash.com/?${UTM}`],
    ]);
    await userEvent.unhover(tiles()[1]!);
    const other = tiles()[4]!.parentElement!.querySelector<HTMLElement>(".credit")!;
    tiles()[4]!.focus();
    await expect.poll(() => getComputedStyle(other).opacity).toBe("1");
  });

  it("arrow keys walk the grid by one and by a row; up from the first row returns to the search", async () => {
    await setup();
    await expect.poll(() => tiles().length).toBe(30);
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(tiles()[0]);
    await userEvent.keyboard("{ArrowRight}{ArrowDown}");
    expect(document.activeElement).toBe(tiles()[4]);
    expect(tiles()[4]!.tabIndex).toBe(0);
    expect(tiles()[0]!.tabIndex).toBe(-1);
    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(tiles()[29]);
    await userEvent.keyboard("{Home}{ArrowLeft}");
    expect(document.activeElement).toBe(tiles()[0]);
    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(input());
  });

  it("Enter on a tile sets the cover (50 / 50, no session), then sends the download trigger once; the tile is marked", async () => {
    const s = await setup();
    await expect.poll(() => tiles().length).toBe(30);
    await userEvent.keyboard("{ArrowDown}{ArrowRight}{Enter}");
    const set = s.run.mock.calls.filter((c) => c[0] === "task.setCover");
    expect(set).toHaveLength(1);
    expect(set[0]![1]).toEqual({
      id: "t1",
      cover: expect.objectContaining({ ref: "/fixtures/p101.jpg?ixid=x101", photoId: "p101", color: "#336699", authorName: "Author 101", authorUsername: "author101", focusX: 50, focusY: 50 }),
    });
    expect(s.engine.tasks.get("t1")!.cover?.photoId).toBe("p101");
    expect(s.fake.uses).toEqual([{ id: "p101", downloadLocation: "https://api.unsplash.com/photos/p101/download?ixid=x101" }]);
    await s.sync();
    await expect.poll(() => tiles()[1]!.getAttribute("aria-pressed")).toBe("true");
    expect(tiles()[0]!.getAttribute("aria-pressed")).toBe("false");
    // The picker stays open; the same photo again changes nothing and sends nothing.
    await userEvent.keyboard("{Enter}");
    expect(s.fake.uses).toHaveLength(1);
    expect(s.onclose).not.toHaveBeenCalled();
  });

  it("retries the download trigger once, 30 s after a network or upstream failure", async () => {
    let n = 0;
    const s = await setup({ photos: fakePhotos({ use: () => (n++ < 5 ? { ok: false, error: "network" } : { ok: true, value: undefined }) }) });
    await expect.poll(() => tiles().length).toBe(30);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    tiles()[2]!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(s.fake.uses).toHaveLength(1);
    vi.advanceTimersByTime(29_999);
    expect(s.fake.uses).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(s.fake.uses).toHaveLength(2);
    await Promise.resolve();
    await Promise.resolve();
    vi.advanceTimersByTime(120_000);
    expect(s.fake.uses).toHaveLength(2); // one retry only
  });

  it("does not retry a refused trigger", async () => {
    const s = await setup({ photos: fakePhotos({ use: () => ({ ok: false, error: "bad_request" }) }) });
    await expect.poll(() => tiles().length).toBe(30);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    tiles()[0]!.click();
    await Promise.resolve();
    await Promise.resolve();
    vi.advanceTimersByTime(60_000);
    expect(s.fake.uses).toHaveLength(1);
  });

  it("marks the current cover's tile and offers Remove cover in its header", async () => {
    const s = await setup({ covered: true, photos: fakePhotos({ perPage: 3 }) });
    await expect.poll(() => tiles().length).toBe(3);
    expect(tiles().map((t) => t.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
    await userEvent.click(s.screen.getByRole("button", { name: "Remove cover" }));
    expect(s.run).toHaveBeenCalledWith("task.removeCover", { id: "t1" });
    expect(s.engine.tasks.get("t1")!.cover).toBeUndefined();
    await s.sync();
    await expect.poll(() => document.querySelector(".picker .remove")).toBeNull();
  });

  it("with a list target a tile runs list.setCover for the list, then the download trigger; Remove cover runs list.removeCover", async () => {
    const s = await setup({ listTarget: true, photos: fakePhotos({ perPage: 3 }) });
    await expect.poll(() => tiles().length).toBe(3);
    expect(tiles().map((t) => t.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
    tiles()[2]!.click();
    const set = s.run.mock.calls.filter((c) => c[0] === "list.setCover");
    expect(set).toHaveLength(1);
    expect(set[0]![1]).toMatchObject({ id: "l1", cover: { photoId: "p102", focusX: 50, focusY: 50 } });
    expect(s.run.mock.calls.some((c) => c[0] === "task.setCover")).toBe(false);
    await vi.waitUntil(() => s.fake.uses.length === 1);
    await userEvent.click(s.screen.getByRole("button", { name: "Remove cover" }));
    expect(s.run).toHaveBeenCalledWith("list.removeCover", { id: "l1" });
  });

  it("has no Remove cover without a cover", async () => {
    await setup();
    await expect.poll(() => tiles().length).toBe(30);
    expect(document.querySelector(".picker .remove")).toBeNull();
  });

  /** Presses `Esc` and expects only the picker to close: no keydown reaches the window (the editor's popover). */
  async function escapeClosesOnlyThePicker(s: Awaited<ReturnType<typeof setup>>) {
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    try {
      await userEvent.keyboard("{Escape}");
      expect(s.onclose).toHaveBeenCalledTimes(1);
      expect(outer).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", outer);
    }
  }

  it("Esc after a press on a blank spot (the header's label, a gap) closes the picker only", async () => {
    const s = await setup();
    await expect.poll(() => tiles().length).toBe(30);
    await userEvent.click(document.querySelector<HTMLElement>(".picker .tab")!);
    expect(document.querySelector(".picker")!.contains(document.activeElement)).toBe(true);
    await escapeClosesOnlyThePicker(s);
  });

  // WebKit focuses a pressed button that has a `tabindex` (the tiles' roving one); a press elsewhere lands on
  // the focusable picker content (the blank-spot test above), so either way `Esc` stays in the picker.
  it("Esc after a tile was picked with the pointer closes the picker only (Chromium and WebKit)", async () => {
    const s = await setup();
    await expect.poll(() => tiles().length).toBe(30);
    await userEvent.click(tiles()[3]!);
    expect(s.engine.tasks.get("t1")!.cover?.photoId).toBe("p103");
    expect(document.querySelector(".picker")!.contains(document.activeElement)).toBe(true);
    await escapeClosesOnlyThePicker(s);
  });

  it("Remove cover moves focus to the search, so Esc then closes the picker only", async () => {
    const s = await setup({ covered: true, photos: fakePhotos({ perPage: 3 }) });
    await expect.poll(() => tiles().length).toBe(3);
    await userEvent.click(s.screen.getByRole("button", { name: "Remove cover" }));
    await s.sync();
    expect(document.querySelector(".picker .remove")).toBeNull();
    expect(document.activeElement).toBe(input());
    await escapeClosesOnlyThePicker(s);
  });

  it("a press on a hovered tile's credit, off its links, picks the photo", async () => {
    const s = await setup();
    await expect.poll(() => tiles().length).toBe(30);
    const tile = tiles()[1]!;
    await userEvent.hover(tile);
    const r = tile.getBoundingClientRect();
    await userEvent.click(tile, { position: { x: 3, y: r.height - 4 } });
    expect(s.engine.tasks.get("t1")!.cover?.photoId).toBe("p101");
  });

  it("Esc closes the picker only: the key goes no further", async () => {
    const s = await setup();
    await expect.poll(() => tiles().length).toBe(30);
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    try {
      await userEvent.keyboard("{Escape}");
      expect(s.onclose).toHaveBeenCalledTimes(1);
      expect(outer).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", outer);
    }
  });

  it("loads the next page at the grid's end, three pages at most", async () => {
    const s = await setup({ photos: fakePhotos({ totalPages: 340 }) });
    await expect.poll(() => tiles().length).toBe(30);
    const scroller = document.querySelector<HTMLElement>(".picker .results")!;
    for (const want of [60, 90]) {
      scroller.scrollTop = scroller.scrollHeight;
      await expect.poll(() => tiles().length).toBe(want);
    }
    scroller.scrollTop = scroller.scrollHeight;
    await new Promise((r) => setTimeout(r, 100));
    expect(s.fake.searches.map((x) => x.page)).toEqual([1, 2, 3]);
    expect(tiles()).toHaveLength(90);
  });

  it("paints within 16 ms of mounting (the chunk already loaded)", async ({ annotate }) => {
    const engine = fakeEngine({ reactive: true, lists: [list("l1", { kind: ListKind.INBOX })], tasks: [task("t1")] });
    const commands = createCommands(fakeContext(engine, { inboxId: () => "l1" }), createRegistry(commandDefs));
    const at = anchor();
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const target = document.createElement("div");
      document.body.append(target);
      const t0 = performance.now();
      const c = mount(CoverPicker, { target, props: { target: { kind: "task" as const, task: engine.tasks.get("t1")! }, commands, photos: fakePhotos({ auto: false }).client, anchor: at, open: true, onclose: () => {} } });
      flushSync();
      document.querySelector(".picker")!.getBoundingClientRect(); // layout
      times.push(performance.now() - t0);
      void unmount(c);
      target.remove();
    }
    times.sort((a, b) => a - b);
    await annotate(`median ${times[2]!.toFixed(1)} ms of [${times.map((t) => t.toFixed(1)).join(", ")}]`);
    expect(times[2]!).toBeLessThanOrEqual(16);
  });
});

describe("CoverPicker opened on a task's title", () => {
  const found = (q: string, n = 4): PhotoResult<{ photos: Photo[]; totalPages: number }> => ({ ok: true, value: { photos: pageOf(q, 1, n), totalPages: 1 } });

  it("opens with the title in the field, selected and focused, and searches it at once: one request, the grid of its photos", async () => {
    const s = await setup({ title: "Go for a walk" });
    expect(input().value).toBe("Go for a walk");
    expect(s.fake.searches.map((x) => [x.q, x.page])).toEqual([["Go for a walk", 1]]); // no debounce: sent as it mounts
    await expect.poll(() => tiles().length).toBe(30);
    expect(tiles()[0]!.getAttribute("aria-label")).toBe("Photo by Author 100: Go for a walk 1.0");
    expect(missed()).toBeUndefined();
    expect(s.fake.searches).toHaveLength(1);
    await expect.poll(() => document.activeElement).toBe(input());
    await expect.poll(() => [input().selectionStart, input().selectionEnd]).toEqual([0, "Go for a walk".length]);
    // Typing replaces the whole title.
    await userEvent.keyboard("sky");
    expect(input().value).toBe("sky");
  });

  it("searches the title as the server takes it: links dropped, white space collapsed, cut to 100 runes whole", async () => {
    const s = await setup({ title: "  Buy\n a   gift https://example.com/shop?x=1 \t today " });
    expect(input().value).toBe("Buy a gift today");
    expect(s.fake.searches.map((x) => x.q)).toEqual(["Buy a gift today"]);
    await s.screen.unmount();
    anchorEl?.remove();

    const long = await setup({ title: "🙂".repeat(120) });
    expect(Array.from(input().value)).toHaveLength(100);
    expect(() => encodeURIComponent(input().value)).not.toThrow(); // no lone surrogate
    expect(long.fake.searches.map((x) => x.q)).toEqual([input().value]);
  });

  it("opens as ever, empty and on the editorial grid, for an empty, one-character or link-only title", async () => {
    for (const title of ["", "   ", "a", "я", "https://example.com/x"]) {
      const s = await setup({ title });
      expect(input().value, JSON.stringify(title)).toBe("");
      expect(s.fake.searches.map((x) => x.q)).toEqual([""]);
      await expect.poll(() => tiles().length).toBe(30);
      expect(missed()).toBeUndefined();
      await s.screen.unmount();
      anchorEl?.remove();
    }
  });

  it("a list's picker is unchanged: the field is empty and the first search is the editorial grid", async () => {
    const s = await setup({ listTarget: true });
    expect(input().value).toBe("");
    expect(s.fake.searches.map((x) => x.q)).toEqual([""]);
  });

  it("a title with no photos loads the editorial grid under a quiet line, and keeps its text", async () => {
    const s = await setup({ title: "Пойти погулять", photos: fakePhotos({ auto: false }) });
    s.fake.searches[0]!.resolve(none);
    await expect.poll(() => s.fake.searches.map((x) => x.q)).toEqual(["Пойти погулять", ""]); // the fallback follows at once
    // While it loads, the panel already says what happened.
    await expect.poll(() => [...document.querySelectorAll(".picker .note")].map((n) => n.textContent)).toEqual(["Nothing found for “Пойти погулять”", "Loading…"]);
    s.fake.searches[1]!.resolve(found("", 6));
    await expect.poll(() => tiles().length).toBe(6);
    expect(missed()).toBe("Nothing found for “Пойти погулять”");
    expect(document.querySelector('.picker [role="alert"]')).toBeNull();
    expect(input().value).toBe("Пойти погулять");
    // The line is above the grid; no empty panel at any moment.
    expect(document.querySelector(".picker .missed")!.compareDocumentPosition(document.querySelector(".picker .grid")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(s.fake.searches).toHaveLength(2);
  });

  it("the fallback is for the automatic search only: a search the person typed keeps the empty state", async () => {
    const s = await setup({ title: "Пойти погулять", photos: fakePhotos({ auto: false }) });
    s.fake.searches[0]!.resolve(none);
    await expect.poll(() => s.fake.searches.length).toBe(2);
    s.fake.searches[1]!.resolve(found("", 3));
    await expect.poll(() => tiles().length).toBe(3);
    type("zzz");
    enter();
    expect(missed()).toBeUndefined(); // a search of the person's own: the line is gone
    s.fake.searches[2]!.resolve(none);
    await expect.poll(note).toBe("No photos for “zzz”");
    expect(missed()).toBeUndefined();
    expect(s.fake.searches.map((x) => x.q)).toEqual(["Пойти погулять", "", "zzz"]); // no third request for it
  });

  it("typing the title's text away drops the line", async () => {
    const s = await setup({ title: "Пойти погулять", photos: fakePhotos({ auto: false }) });
    s.fake.searches[0]!.resolve(none);
    await expect.poll(() => s.fake.searches.length).toBe(2);
    s.fake.searches[1]!.resolve(found("", 3));
    await expect.poll(missed).toBeDefined();
    type("Пойти погулять!");
    expect(missed()).toBeUndefined();
  });

  it("a failed title search says why and sends no second request", async () => {
    const cases: [PhotoError, string][] = [
      ["unavailable", "Photo search is busy, try again in a minute"],
      ["network", "Photo search needs a connection"],
      ["upstream", "Photo search failed"],
    ];
    for (const [error, text] of cases) {
      const s = await setup({ title: "Go for a walk", photos: fakePhotos({ auto: false }) });
      s.fake.searches[0]!.resolve({ ok: false, error });
      await expect.poll(note).toBe(text);
      await new Promise((r) => setTimeout(r, 30));
      expect(s.fake.searches).toHaveLength(1);
      expect(missed()).toBeUndefined();
      expect(input().value).toBe("Go for a walk");
      await s.screen.unmount();
      anchorEl?.remove();
    }
  });

  it("a failed fallback says why and sends no third request", async () => {
    const s = await setup({ title: "Go for a walk", photos: fakePhotos({ auto: false }) });
    s.fake.searches[0]!.resolve(none);
    await expect.poll(() => s.fake.searches.length).toBe(2);
    s.fake.searches[1]!.resolve({ ok: false, error: "rate_limited" });
    await expect.poll(note).toBe("Photo search is busy, try again in a minute");
    await new Promise((r) => setTimeout(r, 30));
    expect(s.fake.searches).toHaveLength(2);
    expect(missed()).toBeUndefined();
  });

  it("what the person types while the title's search is on its way wins over its late answer", async () => {
    const s = await setup({ title: "Go for a walk", photos: fakePhotos({ auto: false }) });
    type("sky");
    enter();
    const [title, sky] = s.fake.searches;
    expect(title!.signal!.aborted).toBe(true);
    sky!.resolve(found("sky", 2));
    await expect.poll(() => tiles().length).toBe(2);
    title!.resolve(found("Go for a walk", 7));
    await new Promise((r) => setTimeout(r, 30));
    expect(tiles()).toHaveLength(2);
    expect(s.fake.searches).toHaveLength(2);
  });

  it("an empty title answer after the person began typing starts no fallback: their search follows", async () => {
    const s = await setup({ title: "Go for a walk", photos: fakePhotos({ auto: false }) });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    type("se");
    s.fake.searches[0]!.resolve(none);
    for (let i = 0; i < 4; i++) await Promise.resolve();
    expect(s.fake.searches.map((x) => x.q)).toEqual(["Go for a walk"]);
    vi.advanceTimersByTime(400);
    expect(s.fake.searches.map((x) => x.q)).toEqual(["Go for a walk", "se"]);
  });

  it("what the person types while the fallback is on its way wins over its late answer", async () => {
    const s = await setup({ title: "Go for a walk", photos: fakePhotos({ auto: false }) });
    s.fake.searches[0]!.resolve(none);
    await expect.poll(() => s.fake.searches.length).toBe(2);
    const fallback = s.fake.searches[1]!;
    type("sky");
    enter();
    expect(fallback.signal!.aborted).toBe(true);
    s.fake.searches[2]!.resolve(found("sky", 2));
    await expect.poll(() => tiles().length).toBe(2);
    fallback.resolve(found("", 9));
    await new Promise((r) => setTimeout(r, 30));
    expect(tiles().map((t) => t.getAttribute("aria-label"))).toEqual(["Photo by Author 100: sky 1.0", "Photo by Author 101: sky 1.1"]);
    expect(missed()).toBeUndefined();
  });

  it("clearing the field while the title is being searched loads the editorial grid, not an empty panel", async () => {
    const s = await setup({ title: "Go for a walk", photos: fakePhotos({ auto: false }) });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    type("");
    vi.advanceTimersByTime(400);
    expect(s.fake.searches.map((x) => x.q)).toEqual(["Go for a walk", ""]);
    expect(s.fake.searches[0]!.signal!.aborted).toBe(true);
    s.fake.searches[1]!.resolve(found("", 5));
    vi.useRealTimers();
    await expect.poll(() => tiles().length).toBe(5);
  });

  it("reads the title once: a rename while the picker is open leaves the field and the search alone", async () => {
    const s = await setup({ title: "Go for a walk" });
    await expect.poll(() => tiles().length).toBe(30);
    await s.screen.rerender({ target: { kind: "task" as const, task: task("t1", { title: "Something else" }) } });
    expect(input().value).toBe("Go for a walk");
    await new Promise((r) => setTimeout(r, 30));
    expect(s.fake.searches).toHaveLength(1);
  });
});

/** An editor root stand-in: EditorCover finds the strip and the bar (checkbox, schedule, flag) among its siblings. */
function editorRoot(withStrip: boolean): HTMLElement {
  const root = document.createElement("div");
  root.style.cssText = "position: fixed; top: 40px; left: 520px; width: 380px;";
  root.innerHTML = `${withStrip ? '<div class="strip" style="height: 120px"></div>' : ""}<div class="bar" style="height: 32px"></div>`;
  document.body.append(root);
  anchorEl = root;
  return root;
}

describe("EditorCover", () => {
  it("a request opens the picker at the bar and is acknowledged; a newer one while it is open focuses its search again", async () => {
    const engine = fakeEngine({ reactive: true, lists: [list("l1", { kind: ListKind.INBOX })], tasks: [task("t1")] });
    const commands = createCommands(fakeContext(engine, { inboxId: () => "l1" }), createRegistry(commandDefs));
    const oncover = vi.fn();
    const root = editorRoot(false);
    const props = { task: engine.tasks.get("t1")!, commands, session: "s1", mode: "compact" as const, photos: fakePhotos().client, oncover };
    const screen = await render(EditorCover, { target: root, props });
    expect(document.querySelector(".picker")).toBeNull();
    await screen.rerender({ request: 1 });
    await expect.poll(() => document.activeElement).toBe(input());
    expect(oncover).toHaveBeenCalledTimes(1);
    // Beside the bar (left-start): its top at the bar's top.
    const bar = root.querySelector(".bar")!.getBoundingClientRect();
    const pop = document.querySelector<HTMLElement>('[aria-label="Cover photo"]')!.getBoundingClientRect();
    expect(Math.round(pop.top)).toBe(Math.round(bar.top));
    expect(pop.right).toBeLessThanOrEqual(bar.left);
    const other = document.createElement("button");
    document.body.append(other);
    other.focus();
    await screen.rerender({ request: 2 });
    await expect.poll(() => document.activeElement).toBe(input());
    expect(oncover).toHaveBeenCalledTimes(2);
    other.remove();
  });

  it("lays the strip's controls over the strip only when there is a cover", async () => {
    const engine = fakeEngine({ reactive: true, lists: [list("l1", { kind: ListKind.INBOX })], tasks: [covered("t1")] });
    const commands = createCommands(fakeContext(engine, { inboxId: () => "l1" }), createRegistry(commandDefs));
    const root = editorRoot(true);
    const screen = await render(EditorCover, { target: root, props: { task: engine.tasks.get("t1")!, commands, session: "s1", mode: "compact" } });
    await expect.element(screen.getByRole("button", { name: "Reposition" })).toBeInTheDocument();
    await screen.rerender({ task: task("t1") });
    expect(document.querySelector(".controls")).toBeNull();
  });
});
