import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import { commandDefs, createCommands, createRegistry } from "../lib/commands";
import { ListKind } from "../lib/core/pb/todopia/sync/v1/entities_pb";
import { fakeContext, fakeEngine } from "../../test/commands-fixtures";
import { list, ts } from "../../test/sync-fixtures";

// The `pickListCover` port's host (list covers spec §4.4): the cover picker from its lazy chunk, anchored
// under the list's sidebar row (`[data-list-id]`). No test reaches the network: the picker's shared photos
// client is a fake that answers every search with no photos.

vi.mock("../lib/sync/photos", async () => {
  const actual = await vi.importActual<typeof import("../lib/sync/photos")>("../lib/sync/photos");
  return {
    ...actual,
    createPhotosClient: () => ({
      search: () => Promise.resolve({ ok: true as const, value: { photos: [], totalPages: 0 } }),
      use: () => Promise.resolve({ ok: true as const, value: undefined }),
    }),
  };
});

const chunk = vi.hoisted(() => ({ load: undefined as (() => Promise<unknown>) | undefined }));

vi.mock("./cover-picker-chunk", async () => {
  const actual = await vi.importActual<typeof import("./cover-picker-chunk")>("./cover-picker-chunk");
  return {
    loadCoverPicker: () => (chunk.load ? chunk.load() : actual.loadCoverPicker()),
    loadedCoverPicker: () => (chunk.load ? undefined : actual.loadedCoverPicker()),
  };
});

import ListCoverHost from "./ListCoverHost.svelte";

const actualChunk = () => vi.importActual<typeof import("./cover-picker-chunk")>("./cover-picker-chunk").then((m) => m.loadCoverPicker());

const rows: HTMLElement[] = [];

/** A sidebar row's slot as `Sidebar` renders it. */
function row(id: string, top: number) {
  const el = document.createElement("div");
  el.dataset.listId = id;
  el.style.cssText = `position: fixed; top: ${top}px; left: 900px; width: 300px; height: 36px;`;
  document.body.append(el);
  rows.push(el);
  return el;
}

function newEngine() {
  return fakeEngine({
    reactive: true,
    lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" }), list("L1", { name: "Work", sortKey: "b" }), list("L2", { name: "Home", sortKey: "c" })],
  });
}

async function setup() {
  const engine = newEngine();
  const commands = createCommands(fakeContext(engine, { inboxId: () => "l1" }), createRegistry(commandDefs));
  const screen = await render(ListCoverHost, { props: { engine, commands } });
  return { engine, commands, screen };
}

const picker = () => page.getByRole("dialog", { name: "Cover photo" });
const pickerEl = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Cover photo"]');

beforeEach(async () => {
  await page.viewport(1280, 800);
});
afterEach(() => {
  chunk.load = undefined;
  for (const el of rows.splice(0)) el.remove();
});

describe("ListCoverHost", () => {
  it("opens the picker under the list's row; Esc closes it", async () => {
    const anchor = row("L1", 100);
    const s = await setup();
    s.screen.component.open("L1");

    await expect.element(picker()).toBeVisible();
    const a = anchor.getBoundingClientRect();
    await expect.poll(() => pickerEl()!.getBoundingClientRect().top).toBeGreaterThanOrEqual(a.bottom - 1);
    expect(Math.abs(pickerEl()!.getBoundingClientRect().left - a.left)).toBeLessThan(2);

    await userEvent.keyboard("{Escape}");
    await expect.poll(pickerEl).toBeNull();
  });

  it("does nothing visible for a list with no row", async () => {
    const s = await setup();
    s.screen.component.open("L1");
    await new Promise((r) => setTimeout(r, 100));
    expect(pickerEl()).toBeNull();
  });

  it("a second open replaces the first", async () => {
    row("L1", 100);
    const second = row("L2", 400);
    const s = await setup();
    s.screen.component.open("L1");
    await expect.element(picker()).toBeVisible();

    s.screen.component.open("L2");
    await expect.poll(() => pickerEl()?.getBoundingClientRect().top ?? 0).toBeGreaterThanOrEqual(second.getBoundingClientRect().bottom - 1);
    expect(document.querySelectorAll('[role="dialog"][aria-label="Cover photo"]')).toHaveLength(1);
  });

  it("closes when the list is trashed or deleted", async () => {
    row("L1", 100);
    row("L2", 400);
    const s = await setup();
    s.screen.component.open("L1");
    await expect.element(picker()).toBeVisible();
    s.engine.lists.set("L1", list("L1", { name: "Work", sortKey: "b", deletedAt: ts(1_000), trashBatchId: "b1" }));
    await expect.poll(pickerEl).toBeNull();

    s.screen.component.open("L2");
    await expect.element(picker()).toBeVisible();
    s.engine.lists.delete("L2");
    await expect.poll(pickerEl).toBeNull();
  });

  it("closes when its row leaves the DOM on a scroll (a windowed row scrolled away)", async () => {
    const anchor = row("L1", 100);
    const s = await setup();
    s.screen.component.open("L1");
    await expect.element(picker()).toBeVisible();
    anchor.remove();
    document.dispatchEvent(new Event("scroll"));
    await expect.poll(pickerEl).toBeNull();
  });

  it("stays open on a scroll while its row is in the DOM", async () => {
    row("L1", 100);
    const s = await setup();
    s.screen.component.open("L1");
    await expect.element(picker()).toBeVisible();
    document.dispatchEvent(new Event("scroll"));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    expect(pickerEl()).not.toBeNull();
  });

  it("closes on an engine change", async () => {
    row("L1", 100);
    const s = await setup();
    s.screen.component.open("L1");
    await expect.element(picker()).toBeVisible();
    const engine = newEngine();
    await s.screen.rerender({ engine, commands: createCommands(fakeContext(engine, { inboxId: () => "l1" }), createRegistry(commandDefs)) });
    await expect.poll(pickerEl).toBeNull();
  });

  it("says Loading… under the row until the chunk arrives; a failed load says so and the next open retries", async () => {
    row("L1", 100);
    const load = vi.fn<() => Promise<unknown>>().mockRejectedValueOnce(new Error("offline"));
    chunk.load = load;
    const s = await setup();
    s.screen.component.open("L1");
    await expect.element(page.getByRole("alert")).toHaveTextContent("The cover picker could not load.");
    await userEvent.keyboard("{Escape}");
    await expect.poll(pickerEl).toBeNull();

    let release!: (m: unknown) => void;
    load.mockImplementation(() => new Promise((r) => (release = r)));
    s.screen.component.open("L1");
    await expect.element(page.getByRole("status")).toHaveTextContent("Loading…");
    release(await actualChunk());
    await expect.element(page.getByLabelText("Search photos")).toBeVisible();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
