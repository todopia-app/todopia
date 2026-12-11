import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { ListKind, Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { list, mut } from "../../../test/sync-fixtures";
import ListPicker from "./ListPicker.svelte";

// Inbox, Work › Projects › Q1, Home: a nested tree.
const tree = () =>
  fakeEngine({
    reactive: true,
    lists: [
      list("inbox", { kind: ListKind.INBOX, sortKey: "a0", name: "Inbox" }),
      list("work", { sortKey: "a", name: "Work", color: "blue" }),
      list("projects", { sortKey: "a", name: "Projects", parentId: "work" }),
      list("q1", { sortKey: "a", name: "Q1", parentId: "projects" }),
      list("home", { sortKey: "b", name: "Home", color: "green" }),
    ],
  });

describe("ListPicker", () => {
  it("is a palette named by its title: the filter field, with the title as its placeholder, then the options", async () => {
    const screen = await render(ListPicker, { props: { engine: tree(), title: "Move to list…", onpick: () => {}, onclose: () => {} } });
    const dialog = screen.getByRole("dialog", { name: "Move to list…" });
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog.getByRole("combobox", { name: "Filter lists" })).toHaveAttribute("placeholder", "Move to list…");
    await expect.element(dialog.getByRole("listbox", { name: "Move to list…" })).toBeVisible();
  });

  it("nests the lists under their parents by depth, then lists the matches flat with their path while filtering", async () => {
    const screen = await render(ListPicker, { props: { engine: tree(), title: "Move to list…", onpick: () => {}, onclose: () => {} } });
    const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    await expect.element(screen.getByRole("option", { name: "Q1" })).toBeVisible();
    expect(options().map((o) => [o.querySelector(".label")?.textContent, o.dataset.depth])).toEqual([
      ["Inbox", "1"],
      ["Work", "1"],
      ["Projects", "2"],
      ["Q1", "3"],
      ["Home", "1"],
    ]);

    await userEvent.fill(screen.getByRole("combobox", { name: "Filter lists" }), "q1");
    await expect.poll(() => options().length).toBe(1);
    const q1 = screen.getByRole("option", { name: /^Q1/ });
    await expect.element(q1).toHaveAttribute("data-depth", "1");
    expect(q1.element().textContent?.trim()).toMatch(/^Q1\s+Work \/ Projects$/);
  });

  it("marks the current list with aria-current, and Top level when current is null", async () => {
    const screen = await render(ListPicker, {
      props: { engine: tree(), title: "Move to list…", current: "projects", onpick: () => {}, onclose: () => {} },
    });
    await expect.element(screen.getByRole("option", { name: "Projects" })).toHaveAttribute("aria-current", "true");
    expect(document.querySelectorAll('[role="option"][aria-current]')).toHaveLength(1);
    // The mark does not move the active option: the first enabled one stays active.
    await expect.element(screen.getByRole("option", { name: "Inbox" })).toHaveAttribute("aria-selected", "true");

    await screen.rerender({ allowTop: true, current: null });
    await expect.element(screen.getByRole("option", { name: "Top level" })).toHaveAttribute("aria-current", "true");
    expect(document.querySelectorAll('[role="option"][aria-current]')).toHaveLength(1);
  });

  it("follows the pointer, picks on a click, and closes on Esc", async () => {
    const onpick = vi.fn();
    const onclose = vi.fn();
    const screen = await render(ListPicker, { props: { engine: tree(), title: "Move to list…", onpick, onclose } });
    await screen.getByRole("option", { name: "Home" }).hover();
    await expect.element(screen.getByRole("option", { name: "Home" })).toHaveAttribute("aria-selected", "true");
    await screen.getByRole("option", { name: "Home" }).click();
    expect(onpick).toHaveBeenCalledExactlyOnceWith("home");
    await expect.element(screen.getByRole("combobox", { name: "Filter lists" })).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(onclose).toHaveBeenCalledOnce();
  });

  it("keeps the active option by id when a list is inserted above it", async () => {
    const engine = fakeEngine({
      reactive: true,
      lists: [
        list("inbox", { kind: ListKind.INBOX, sortKey: "a0", name: "Inbox" }),
        list("a", { sortKey: "a", name: "A" }),
        list("c", { sortKey: "c", name: "C" }),
      ],
    });
    const onpick = vi.fn();
    const screen = await render(ListPicker, {
      props: { engine, title: "Move to list", onpick, onclose: () => {} },
    });
    const field = screen.getByRole("combobox", { name: "Filter lists" });
    await expect.element(field).toHaveFocus();

    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(screen.getByRole("option", { name: "C" })).toHaveAttribute("aria-selected", "true");

    // A list delta (another device) lands between the arrows and Enter, above the active option.
    engine.mutate([mut("m1", Op.CREATE, "b", { list: { sortKey: "b", name: "B" } })]);
    await expect.element(screen.getByRole("option", { name: "B" })).toBeInTheDocument();
    await expect.element(screen.getByRole("option", { name: "C" })).toHaveAttribute("aria-selected", "true");

    await userEvent.keyboard("{Enter}");
    expect(onpick).toHaveBeenCalledExactlyOnceWith("c");
  });
});
