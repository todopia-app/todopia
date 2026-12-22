import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync } from "svelte";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import { commandDefs, createCommands, createRegistry, type Overlay } from "../lib/commands";
import { atWallTime, deviceZone, epochDayOf, parseIsoDate } from "../lib/core/time";
import type * as PaletteModule from "../lib/features/palette";
import { fakeContext, fakeEngine } from "../../test/commands-fixtures";

// The overlay host renders nothing until the palette chunk has loaded (M4c R14), then the dialog;
// with the chunk loaded, a later open renders in the same flush.

let resolveLoad!: (m: typeof PaletteModule) => void;
let loadedModule: typeof PaletteModule | undefined;
let rejectLoad!: (e: Error) => void;
const loadPalette = vi.fn(
  () =>
    new Promise<typeof PaletteModule>((r, j) => {
      resolveLoad = (m) => r((loadedModule = m));
      rejectLoad = j;
    }),
);

vi.mock("./palette-chunk", () => ({ loadPalette: () => loadPalette(), loadedPalette: () => loadedModule }));

import OverlayHost from "./OverlayHost.svelte";

const dialog = () => document.querySelector('[data-overlay="shortcuts"]');

/** A ports stand-in answering a fixed overlay (a new object per state: the host re-derives from the prop). */
const portsAt = (overlay: Overlay | null) => ({ overlay: () => overlay, showOverlay: vi.fn() });

async function setup(overlay: Overlay | null, ui = portsAt(overlay)) {
  const engine = fakeEngine({ reactive: true });
  const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
  const search = { query: () => Promise.resolve({ open: [], done: [], openTotal: 0, doneTotal: 0 }), archiveIndexed: true, dispose() {} };
  const screen = await render(OverlayHost, { props: { ui, commands, engine, search, userId: undefined } });
  return { screen, ui, commands, search };
}

const actualPalette = () => vi.importActual<typeof PaletteModule>("../lib/features/palette");

beforeEach(async () => {
  await page.viewport(1280, 800);
  loadedModule = undefined;
  loadPalette.mockClear();
});

describe("OverlayHost", () => {
  it("renders nothing while the chunk loads, then the dialog when it resolves", async () => {
    const s = await setup("shortcuts");
    await expect.poll(() => loadPalette.mock.calls.length).toBe(1);
    expect(dialog()).toBeNull();
    resolveLoad(await vi.importActual<typeof PaletteModule>("../lib/features/palette"));
    await expect.poll(dialog).not.toBeNull();
    s.screen.unmount();
  });

  it("keeps what is typed while the palette's chunk loads: it becomes the query, and no shortcut runs", async () => {
    const s = await setup("palette");
    const seen = vi.fn(); // the shell's own listener, which would run `c`, `t`, … as shortcuts
    window.addEventListener("keydown", seen);
    await expect.poll(() => loadPalette.mock.calls.length).toBe(1);
    await userEvent.keyboard("calx{Backspace}e{Enter}");
    expect(seen).not.toHaveBeenCalled();
    resolveLoad(await actualPalette());
    const field = page.getByRole("combobox", { name: "Search or run a command" });
    await expect.element(field).toHaveValue("cale");
    await expect.element(field).toHaveFocus();
    await userEvent.keyboard("ndar"); // after what was typed, not before it
    await expect.element(field).toHaveValue("calendar");
    window.removeEventListener("keydown", seen);
    s.screen.unmount();
  });

  it("what was typed while it loaded is gone at the next open", async () => {
    const s = await setup("palette");
    await expect.poll(() => loadPalette.mock.calls.length).toBe(1);
    await userEvent.keyboard("cal");
    resolveLoad(await actualPalette());
    const field = page.getByRole("combobox", { name: "Search or run a command" });
    await expect.element(field).toHaveValue("cal");
    await s.screen.rerender({ ui: portsAt(null) });
    await expect.element(field).not.toBeInTheDocument();
    await s.screen.rerender({ ui: portsAt("palette") });
    await expect.element(field).toHaveValue("");
    s.screen.unmount();
  });

  it("Esc closes a palette that has not loaded yet", async () => {
    const s = await setup("palette");
    await expect.poll(() => loadPalette.mock.calls.length).toBe(1);
    await userEvent.keyboard("ab{Escape}");
    expect(s.ui.showOverlay.mock.calls).toEqual([[null]]);
    s.screen.unmount();
  });

  it("does not load the chunk while no overlay is open", async () => {
    const s = await setup(null);
    await Promise.resolve();
    expect(loadPalette).not.toHaveBeenCalled();
    s.screen.unmount();
  });

  it("renders an open in the same flush once the chunk is loaded", async () => {
    loadedModule = await vi.importActual<typeof PaletteModule>("../lib/features/palette");
    const s = await setup(null);
    await s.screen.rerender({ ui: portsAt("shortcuts") });
    flushSync(); // no wait for a frame or a microtask: the dialog is in the DOM at once
    expect(dialog()).not.toBeNull();
    expect(loadPalette).not.toHaveBeenCalled();
    s.screen.unmount();
  });

  it("renders an open in the same flush when the chunk finished loading after the mount", async () => {
    const s = await setup(null);
    loadedModule = await vi.importActual<typeof PaletteModule>("../lib/features/palette"); // the idle preload arrives
    await s.screen.rerender({ ui: portsAt("shortcuts") });
    flushSync();
    expect(dialog()).not.toBeNull();
    expect(loadPalette).not.toHaveBeenCalled();
    s.screen.unmount();
  });

  it("leaves the welcome tour to the shell: no palette chunk while it is open, and a failed load could not close it", async () => {
    const s = await setup("onboarding");
    await Promise.resolve();
    expect(loadPalette).not.toHaveBeenCalled();
    expect(s.ui.showOverlay).not.toHaveBeenCalled();
    s.screen.unmount();
  });

  it("closes the overlay when the chunk fails to load, so the next open retries", async () => {
    const s = await setup("shortcuts");
    await expect.poll(() => loadPalette.mock.calls.length).toBe(1);
    rejectLoad(new Error("offline"));
    await expect.poll(() => s.ui.showOverlay.mock.calls).toEqual([[null]]);
    expect(dialog()).toBeNull();
    // the closed overlay reads null; the next open asks again
    await s.screen.rerender({ ui: portsAt(null) });
    await s.screen.rerender({ ui: portsAt("shortcuts") });
    await expect.poll(() => loadPalette.mock.calls.length).toBe(2);
    s.screen.unmount();
  });
});

// The `pickDate` port (M4c R15, "Go to date"): the palette chunk's `DatePicker` dialog with the month
// grid; a picked day answers its epoch day, `Esc` / × answer `undefined`, a second request answers
// the first with `undefined`, and so do an engine change, unmounting and a failed chunk load.
describe("OverlayHost pickDate", () => {
  const ZONE = deviceZone();
  // Monday 16 Nov 2026, 14:20 on the device's wall clock.
  const NOW = atWallTime(parseIsoDate("2026-11-16"), 14 * 60 + 20, ZONE);
  const day = (iso: string) => epochDayOf(parseIsoDate(iso));
  const cell = (iso: string) => document.querySelector<HTMLElement>(`[role="gridcell"][data-date="${iso}"]`);
  const anyDialog = () => document.querySelector('[role="dialog"]');

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: NOW.epochMilliseconds, shouldAdvanceTime: true });
  });
  afterEach(() => vi.useRealTimers());

  it("with the chunk loaded, renders in the same flush: titled, today's month, today focused; arrows move, Enter answers and closes", async () => {
    loadedModule = await actualPalette();
    const s = await setup(null);
    const answer = s.screen.component.pickDate({ title: "Go to date" });
    flushSync();
    expect(anyDialog()).not.toBeNull();
    expect(loadPalette).not.toHaveBeenCalled();
    await expect.element(s.screen.getByRole("dialog", { name: "Go to date" })).toBeVisible();
    await expect.element(s.screen.getByText("November 2026")).toBeVisible();
    await expect.poll(() => document.activeElement === cell("2026-11-16")).toBe(true);
    await userEvent.keyboard("{ArrowDown}{ArrowRight}");
    await expect.poll(() => document.activeElement === cell("2026-11-24")).toBe(true);
    await userEvent.keyboard("{Enter}");
    await expect(answer).resolves.toBe(day("2026-11-24"));
    await expect.poll(anyDialog).toBeNull();
    s.screen.unmount();
  });

  it("before the chunk has loaded, loads it and opens when it arrives; a click on a day answers it", async () => {
    const s = await setup(null);
    const answer = s.screen.component.pickDate({ title: "Go to date" });
    await expect.poll(() => loadPalette.mock.calls.length).toBe(1);
    expect(anyDialog()).toBeNull();
    resolveLoad(await actualPalette());
    await expect.poll(() => document.activeElement === cell("2026-11-16")).toBe(true);
    await userEvent.keyboard("{PageDown}");
    await expect.element(s.screen.getByText("December 2026")).toBeVisible();
    await page.elementLocator(cell("2026-12-25")!).click();
    await expect(answer).resolves.toBe(day("2026-12-25"));
    s.screen.unmount();
  });

  it("a failed chunk load answers undefined (cancelled) and closes no overlay", async () => {
    const s = await setup(null);
    const answer = s.screen.component.pickDate({ title: "Go to date" });
    await expect.poll(() => loadPalette.mock.calls.length).toBe(1);
    rejectLoad(new Error("offline"));
    await expect(answer).resolves.toBeUndefined();
    expect(s.ui.showOverlay).not.toHaveBeenCalled();
    expect(anyDialog()).toBeNull();
    s.screen.unmount();
  });

  it("Esc and × answer undefined", async () => {
    loadedModule = await actualPalette();
    const s = await setup(null);
    const first = s.screen.component.pickDate({ title: "Go to date" });
    await expect.poll(() => document.activeElement === cell("2026-11-16")).toBe(true);
    await userEvent.keyboard("{Escape}");
    await expect(first).resolves.toBeUndefined();
    await expect.poll(anyDialog).toBeNull();
    const second = s.screen.component.pickDate({ title: "Go to date" });
    await s.screen.getByRole("button", { name: "Close" }).click();
    await expect(second).resolves.toBeUndefined();
    await expect.poll(anyDialog).toBeNull();
    s.screen.unmount();
  });

  it("a second request answers the first with undefined and shows the second, on today's month again", async () => {
    loadedModule = await actualPalette();
    const s = await setup(null);
    const first = s.screen.component.pickDate({ title: "First" });
    await expect.element(s.screen.getByRole("dialog", { name: "First" })).toBeVisible();
    await expect.poll(() => document.activeElement === cell("2026-11-16")).toBe(true);
    await userEvent.keyboard("{PageDown}");
    await expect.element(s.screen.getByText("December 2026")).toBeVisible();
    const second = s.screen.component.pickDate({ title: "Second" });
    await expect(first).resolves.toBeUndefined();
    await expect.element(s.screen.getByRole("dialog", { name: "Second" })).toBeVisible();
    await expect.element(s.screen.getByText("November 2026")).toBeVisible();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    await expect.poll(() => document.activeElement === cell("2026-11-16")).toBe(true);
    await userEvent.keyboard("{Enter}");
    await expect(second).resolves.toBe(day("2026-11-16"));
    s.screen.unmount();
  });

  it("an engine change and unmounting answer undefined", async () => {
    loadedModule = await actualPalette();
    const s = await setup(null);
    const first = s.screen.component.pickDate({ title: "Go to date" });
    await expect.element(s.screen.getByRole("dialog")).toBeVisible();
    await s.screen.rerender({ engine: fakeEngine({ reactive: true }) });
    await expect(first).resolves.toBeUndefined();
    await expect.poll(anyDialog).toBeNull();
    const second = s.screen.component.pickDate({ title: "Go to date" });
    await expect.element(s.screen.getByRole("dialog")).toBeVisible();
    s.screen.unmount();
    await expect(second).resolves.toBeUndefined();
  });
});
