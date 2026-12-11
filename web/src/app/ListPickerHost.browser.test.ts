import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import { ListKind } from "../lib/core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../test/commands-fixtures";
import { list } from "../../test/sync-fixtures";
import type * as ListPickerModule from "../lib/widgets/list-picker";

// The `pickList` port's host renders the picker from its lazy chunk (M5b R1): "Loading…" in a dialog
// titled like the picker while the chunk is pending, the picker once it resolves, a message when the
// load fails (× answers `undefined`), and the next request retries.

const chunk = vi.hoisted(() => ({ load: undefined as (() => Promise<unknown>) | undefined }));

vi.mock("./list-picker-chunk", async () => {
  const actual = await vi.importActual<typeof import("./list-picker-chunk")>("./list-picker-chunk");
  return {
    loadListPicker: () => (chunk.load ? chunk.load() : actual.loadListPicker()),
    loadedListPicker: () => (chunk.load ? undefined : actual.loadedListPicker()),
  };
});

import ListPickerHost from "./ListPickerHost.svelte";

const actual = () => vi.importActual<typeof import("./list-picker-chunk")>("./list-picker-chunk").then((m) => m.loadListPicker());

async function setup() {
  const engine = fakeEngine({ reactive: true, lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" })] });
  const screen = await render(ListPickerHost, { props: { engine } });
  return screen;
}

beforeEach(async () => {
  await page.viewport(1280, 800);
});
afterEach(() => {
  chunk.load = undefined;
});

describe("ListPickerHost", () => {
  it("shows Loading… in a titled dialog while the chunk is pending, then the picker", async () => {
    let release!: (m: typeof ListPickerModule) => void;
    chunk.load = () => new Promise((r) => (release = r));
    const screen = await setup();
    const answer = screen.component.pickList({ title: "Move to list" });

    await expect.element(page.getByRole("dialog", { name: "Move to list" })).toBeVisible();
    await expect.element(page.getByRole("status")).toHaveTextContent("Loading…");

    release(await actual());
    await expect.element(page.getByRole("option", { name: "Inbox" })).toBeVisible();
    await page.getByRole("option", { name: "Inbox" }).click();
    expect(await answer).toBe("l1");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shows a message when the chunk fails to load, × answers undefined, and the next request retries", async () => {
    const load = vi.fn<() => Promise<unknown>>().mockRejectedValueOnce(new Error("offline"));
    chunk.load = load;
    const screen = await setup();
    const first = screen.component.pickList({ title: "Move to list" });
    await expect.element(page.getByRole("alert")).toHaveTextContent("The list picker could not load.");

    await page.getByRole("button", { name: "Close" }).click();
    expect(await first).toBeUndefined();

    load.mockImplementation(actual);
    const second = screen.component.pickList({ title: "Move to list" });
    await expect.element(page.getByRole("option", { name: "Inbox" })).toBeVisible();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
    // The picker's × shows only on a phone's sheet or a coarse pointer; Esc closes it here.
    await userEvent.keyboard("{Escape}");
    expect(await second).toBeUndefined();
  });
});
