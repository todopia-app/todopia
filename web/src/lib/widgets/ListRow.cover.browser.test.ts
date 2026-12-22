import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { ListKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, type Commands } from "../commands";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { cover, list } from "../../../test/sync-fixtures";
import ListRow from "./ListRow.svelte";

// A list's cover and its sidebar row (list covers spec §4.4, §4.6): the row never shows the photo (owner 2026-12-22: a
// list is for scanning, the photo is its tasks' cards'); its `⋯` menu sets, changes and removes it, on the Inbox too.

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
});

async function setup(o: { covered?: boolean; inbox?: boolean; openCount?: number } = {}) {
  const over = o.covered ? { cover: cover() } : {};
  const row = o.inbox ? list("inbox", { kind: ListKind.INBOX, name: "Inbox", ...over }) : list("w", { name: "Work", ...over });
  const engine = fakeEngine({ reactive: true, lists: [row] });
  const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
  const target = document.createElement("div");
  target.style.cssText = "width:300px";
  document.body.append(target);
  const screen = await render(ListRow, { target, props: { list: row, depth: 0, collapsed: false, openCount: o.openCount ?? 3, inbox: o.inbox === true, commands } });
  cleanup = () => {
    screen.unmount();
    target.remove();
  };
  return { el: screen.container.querySelector<HTMLElement>(".row")!, commands, name: row.name };
}

const menuItems = () => [...document.querySelectorAll('[role="menuitem"] .label, [role="menuitemradio"] .label')].map((el) => el.textContent?.trim() ?? "");

async function openMenu(el: HTMLElement) {
  el.querySelector<HTMLElement>("[data-list-name]")!.focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await expect.poll(() => menuItems().length).toBeGreaterThan(0);
  return menuItems();
}

describe("a covered list's row", () => {
  it("is a plain row: no photo, no halo", async () => {
    const { el } = await setup({ covered: true });
    expect(el.style.cssText).not.toContain("--cover");
    expect(getComputedStyle(el, "::before").content).toBe("none");
    expect(getComputedStyle(el.querySelector(".name")!).textShadow).toBe("none");
  });
});

describe("a list row's menu and its cover", () => {
  const titleOf = (c: Commands, id: "list.pickParent" | "list.delete", listId: string) => c.title(id, { id: listId });

  it("offers Set cover… without a cover, between Move to… and Delete", async () => {
    const { el, commands } = await setup();
    const items = await openMenu(el);
    expect(items).toContain("Set cover…");
    expect(items).not.toContain("Remove cover");
    expect(items.indexOf("Set cover…")).toBeGreaterThan(items.indexOf(titleOf(commands, "list.pickParent", "w")));
    expect(items.indexOf("Set cover…")).toBeLessThan(items.indexOf(titleOf(commands, "list.delete", "w")));
  });

  it("offers Change cover… and Remove cover with one", async () => {
    const { el } = await setup({ covered: true });
    const items = await openMenu(el);
    expect(items.indexOf("Remove cover")).toBe(items.indexOf("Change cover…") + 1);
  });

  it("offers them on the Inbox too", async () => {
    const { el } = await setup({ inbox: true });
    expect(await openMenu(el)).toContain("Set cover…");
    cleanup?.();
    const covered = await setup({ inbox: true, covered: true });
    const items = await openMenu(covered.el);
    expect(items).toContain("Change cover…");
    expect(items).toContain("Remove cover");
  });
});
