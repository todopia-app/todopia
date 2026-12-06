import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import { ListKind } from "../lib/core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry } from "../lib/commands";
import type * as TrashModule from "../lib/features/trash";
import { fakeContext, fakeEngine } from "../../test/commands-fixtures";
import { list } from "../../test/sync-fixtures";

// The trash host renders the panel from its lazy chunk (M5a R1, A30): "Loading…" while it is pending,
// the panel once it resolves (in the mount's flush when it is already loaded), a message when the
// load fails, and the next mount retries. `focusHeader` before the panel has mounted is kept and
// honoured when it mounts (A4), unless focus moved on meanwhile.

let resolveLoad!: (m: typeof TrashModule) => void;
let rejectLoad!: (e: Error) => void;
let loadedModule: typeof TrashModule | undefined;
const loadTrash = vi.fn(
  () =>
    new Promise<typeof TrashModule>((r, j) => {
      resolveLoad = (m) => r((loadedModule = m));
      rejectLoad = j;
    }),
);

vi.mock("./trash-chunk", () => ({ loadTrash: () => loadTrash(), loadedTrash: () => loadedModule }));

import TrashHost from "./TrashHost.svelte";

const actualTrash = () => vi.importActual<typeof TrashModule>("../lib/features/trash");

let target: HTMLElement;
let outside: HTMLButtonElement;

async function setup(props: { hidden?: boolean } = {}) {
  const engine = fakeEngine({ reactive: true, lists: [list("inbox", { kind: ListKind.INBOX, name: "Inbox" })] });
  const ctx = fakeContext(engine, { inboxId: () => "inbox" });
  ctx.ui.shown = "trash";
  const commands = createCommands(ctx, createRegistry(commandDefs));
  return render(TrashHost, { props: { engine, commands, ...props }, target });
}

const close = () => page.getByRole("button", { name: "Close trash" });

beforeEach(async () => {
  await page.viewport(1280, 800);
  loadedModule = undefined;
  loadTrash.mockClear();
  target = document.body.appendChild(document.createElement("div"));
  target.style.cssText = "display: flex; height: 600px";
  outside = document.body.appendChild(document.createElement("button"));
  outside.textContent = "Outside";
});
afterEach(() => {
  target.remove();
  outside.remove();
});

describe("TrashHost", () => {
  it("shows Loading… while the chunk is pending, then the panel", async () => {
    const screen = await setup();
    await expect.element(page.getByRole("status")).toHaveTextContent("Loading…");
    resolveLoad(await actualTrash());
    await expect.element(page.getByRole("heading", { name: "Trash" })).toBeVisible();
    expect(screen.container.textContent).not.toContain("Loading…");
    screen.unmount();
  });

  it("renders the panel in the mount's flush when the chunk is already loaded; focusHeader focuses × at once", async () => {
    loadedModule = await actualTrash();
    const screen = await setup();
    expect(screen.container.querySelector("h2")?.textContent).toBe("Trash");
    expect(loadTrash).not.toHaveBeenCalled();
    screen.component.focusHeader();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close trash");
    screen.unmount();
  });

  it("a focusHeader before the panel mounted focuses × when it mounts (focus fell to the page)", async () => {
    const screen = await setup();
    await expect.poll(() => loadTrash.mock.calls.length).toBe(1);
    screen.component.focusHeader();
    expect(document.activeElement).toBe(document.body);
    resolveLoad(await actualTrash());
    await expect.element(close()).toHaveFocus();
    screen.unmount();
  });

  it("a focusHeader before the panel mounted focuses × when it mounts (focus stayed where it was asked from)", async () => {
    const screen = await setup();
    outside.focus();
    screen.component.focusHeader();
    resolveLoad(await actualTrash());
    await expect.element(close()).toHaveFocus();
    screen.unmount();
  });

  it("does not take focus that moved on before the panel mounted", async () => {
    const screen = await setup();
    screen.component.focusHeader();
    outside.focus();
    resolveLoad(await actualTrash());
    await expect.element(page.getByRole("heading", { name: "Trash" })).toBeVisible();
    expect(document.activeElement).toBe(outside);
    screen.unmount();
  });

  it("hides the loading line with the panel's slot", async () => {
    const screen = await setup({ hidden: true });
    await expect.poll(() => loadTrash.mock.calls.length).toBe(1);
    expect(screen.container.querySelector('[role="status"]')?.closest("[hidden]")).not.toBeNull();
    screen.unmount();
  });

  it("shows a message when the load fails, and the next mount retries", async () => {
    const first = await setup();
    await expect.poll(() => loadTrash.mock.calls.length).toBe(1);
    rejectLoad(new Error("offline"));
    await expect.element(page.getByRole("alert")).toHaveTextContent("Trash could not load.");
    first.unmount();
    const second = await setup();
    await expect.poll(() => loadTrash.mock.calls.length).toBe(2);
    await expect.element(page.getByRole("status")).toHaveTextContent("Loading…");
    second.unmount();
  });
});
