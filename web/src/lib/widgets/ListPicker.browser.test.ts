import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { ListKind, Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { list, mut } from "../../../test/sync-fixtures";
import ListPicker from "./ListPicker.svelte";

describe("ListPicker", () => {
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
