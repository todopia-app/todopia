import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { ListKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry } from "../commands";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { list } from "../../../test/sync-fixtures";
import ListRow from "./ListRow.svelte";

// One list header of the sidebar tree: the name click collapses (ADR 0039), rename is the menu's.

async function setup(o: { inbox?: boolean; set?: readonly string[] } = {}) {
  const row = o.inbox ? list("inbox", { kind: ListKind.INBOX, name: "Inbox" }) : list("w", { name: "Work" });
  const engine = fakeEngine({ reactive: true, lists: [row, list("h", { name: "Home", sortKey: "b" })] });
  const ctx = fakeContext(engine);
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(ListRow, { props: { list: row, depth: 0, collapsed: false, openCount: 0, inbox: o.inbox === true, commands, set: o.set } });
  // `app`'s focus port, as far as this test needs it: Rename asks the sidebar, which switches the row to its field.
  ctx.ui.focus.mockImplementation((t) => {
    if (t.kind === "listName") (screen.component as unknown as { startEditing(): void }).startEditing();
  });
  return { run, screen };
}
const menuItems = () => [...document.querySelectorAll('[role="menuitem"] .label, [role="menuitemradio"] .label')].map((el) => el.textContent?.trim() ?? "");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ListRow", () => {
  it("a click on a custom list's name toggles its collapse and starts no rename", async () => {
    const s = await setup();
    const name = s.screen.getByRole("button", { name: "Work", exact: true });
    await expect.element(name).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(name);
    expect(s.run).toHaveBeenCalledExactlyOnceWith("sidebar.toggleCollapsed", { key: "w" });
    expect(s.screen.getByRole("textbox", { name: "List name" }).query()).toBeNull();
    await expect.element(name).toHaveAttribute("data-list-name");
  });

  it("the Inbox's name toggles too", async () => {
    const s = await setup({ inbox: true });
    await userEvent.click(s.screen.getByRole("button", { name: "Inbox", exact: true }));
    expect(s.run).toHaveBeenCalledExactlyOnceWith("sidebar.toggleCollapsed", { key: "inbox" });
  });

  it("a modified click is the selection's: it toggles nothing", async () => {
    const s = await setup();
    const name = s.screen.getByRole("button", { name: "Work", exact: true });
    await userEvent.click(name, { modifiers: ["Shift"] });
    await userEvent.click(name, { modifiers: ["Meta"] });
    await userEvent.click(name, { modifiers: ["Control"] });
    expect(s.run).not.toHaveBeenCalled();
  });

  it("Rename in the menu opens the field", async () => {
    const s = await setup();
    (s.screen.getByRole("button", { name: "Work", exact: true }).element() as HTMLElement).focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Rename" }));
    await expect.element(s.screen.getByRole("textbox", { name: "List name" })).toBeVisible();
  });

  it("the menu: the edits, the colours as one line, Delete alone last; the Inbox has its cover and colour only", async () => {
    const rows = () => [...document.querySelectorAll('[role="menu"] :is([role="menuitem"], [role="group"], [role="separator"])')].map((el) => el.getAttribute("aria-label") ?? el.querySelector(".label")?.textContent ?? "—");
    const s = await setup();
    await userEvent.click(s.screen.getByRole("button", { name: "Work", exact: true }), { button: "right" });
    expect(rows()).toEqual(["Rename", "New sublist", "Move list to…", "Set cover…", "—", "Colour", "—", "Delete list"]);
    await userEvent.keyboard("{Escape}");
    await s.screen.unmount();
    const inbox = await setup({ inbox: true });
    await userEvent.click(inbox.screen.getByRole("button", { name: "Inbox", exact: true }), { button: "right" });
    expect(rows()).toEqual(["Set cover…", "—", "Colour"]);
  });

  it("with `set` the menu is Move 2 lists to… and Delete 2 lists only", async () => {
    const s = await setup({ set: ["w", "h"] });
    (s.screen.getByRole("button", { name: "Work", exact: true }).element() as HTMLElement).focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect.poll(menuItems).toEqual(["Move 2 lists to…", "Delete 2 lists"]);
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Delete 2 lists" }));
    expect(s.run).toHaveBeenCalledWith("list.delete", { ids: ["w", "h"] });
  });
});
