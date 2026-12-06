import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { ListKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry } from "../../commands";
import type { AddTarget } from "../../model/sidebar";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { list, tag, task } from "../../../../test/sync-fixtures";
import TaskDraft from "./TaskDraft.svelte";

// The group's inline new-task field (M4b spec §8.3, A24): Enter creates and keeps it open and
// empty, an unavailable create keeps the text, Esc closes, blur creates with text and closes.
// M5a (A32): a backlog draft says so and creates in the backlog.

// A link's id is a UUIDv5 of the pair: a tag a task is linked to needs a real UUID.
const LINKED = "00000000-0000-7000-8000-000000000011";

async function setup(group: AddTarget = { by: "list", listId: "w" }, backlog = false) {
  const engine = fakeEngine({
    reactive: true,
    lists: [list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" }), list("w", { name: "Work", sortKey: "b" })],
    tags: [tag("g", { name: "errands" }), tag(LINKED, { name: "linked" })],
    tasks: [task("t0", { listId: "w" })],
  });
  const commands = createCommands(fakeContext(engine, { inboxId: () => "inbox" }), createRegistry(commandDefs));
  const real = commands.run.bind(commands);
  const run = vi.spyOn(commands, "run");
  const onclose = vi.fn();
  // Something else to move the focus to.
  const outside = document.body.appendChild(document.createElement("button"));
  const screen = await render(TaskDraft, { props: { engine, group, depth: 2, commands, onclose, backlog } });
  const input = screen.getByRole("textbox", { name: "New task" });
  return { engine, run, real, onclose, screen, input, outside };
}

const titles = (engine: ReturnType<typeof fakeEngine>) => [...engine.tasks.values()].filter((t) => t.id !== "t0").map((t) => t.title);

afterEach(() => {
  vi.restoreAllMocks();
  document.querySelectorAll("body > button").forEach((b) => b.remove());
});

describe("TaskDraft", () => {
  it("takes focus, names its group, and carries data-app-undo", async () => {
    const s = await setup();
    await expect.element(s.input).toHaveFocus();
    await expect.element(s.input).toHaveAttribute("placeholder", "Add a task to Work");
    await expect.element(s.input).toHaveAttribute("data-app-undo");
    await expect.element(s.input).toHaveAttribute("autocomplete", "off");
  });

  it("names every kind of group in the placeholder", async () => {
    const cases: [AddTarget, string][] = [
      [{ by: "priority", priority: 3 }, "Add a High priority task"],
      [{ by: "priority", priority: 1 }, "Add a Low priority task"],
      [{ by: "priority", priority: 0 }, "Add a task without priority"],
      [{ by: "tag", tagId: "g" }, "Add a task tagged #errands"],
      [{ by: "tag", tagId: null }, "Add a task to Inbox"],
    ];
    for (const [group, text] of cases) {
      const s = await setup(group);
      await expect.element(s.input, { timeout: 500 }).toHaveAttribute("placeholder", text);
      await s.screen.unmount();
    }
  });

  it("names every kind of group in a backlog draft's placeholder", async () => {
    const cases: [AddTarget, string][] = [
      [{ by: "list", listId: "w" }, "Add a backlog task to Work"],
      [{ by: "priority", priority: 3 }, "Add a backlog task with High priority"],
      [{ by: "priority", priority: 2 }, "Add a backlog task with Medium priority"],
      [{ by: "priority", priority: 0 }, "Add a backlog task without priority"],
      [{ by: "tag", tagId: "g" }, "Add a backlog task tagged #errands"],
      [{ by: "tag", tagId: null }, "Add a backlog task without tags"],
    ];
    for (const [group, text] of cases) {
      const s = await setup(group, true);
      await expect.element(s.input, { timeout: 500 }).toHaveAttribute("placeholder", text);
      await s.screen.unmount();
    }
  });

  it("a backlog draft creates through task.create {backlog: true}", async () => {
    const s = await setup({ by: "list", listId: "w" }, true);
    await userEvent.type(s.input, "Someday{Enter}");
    expect(s.run).toHaveBeenCalledWith("task.create", { title: "Someday", group: { by: "list", listId: "w" }, backlog: true });
    expect([...s.engine.tasks.values()].find((t) => t.title === "Someday")?.status).toBe(TaskStatus.BACKLOG);
  });

  it("Enter creates in the group and stays open, empty and focused", async () => {
    const s = await setup({ by: "priority", priority: 2 });
    await userEvent.type(s.input, "Call the bank{Enter}");
    expect(s.run).toHaveBeenCalledWith("task.create", { title: "Call the bank", group: { by: "priority", priority: 2 } });
    expect(titles(s.engine)).toEqual(["Call the bank"]);
    await expect.element(s.input).toHaveValue("");
    await expect.element(s.input).toHaveFocus();
    await userEvent.type(s.input, "Pay rent{Enter}");
    expect(titles(s.engine)).toEqual(["Call the bank", "Pay rent"]);
    expect(s.onclose).not.toHaveBeenCalled();
  });

  it("a create that lands later (a Tag group's link waits for the UUIDv5 chunk) is accepted: the field clears and one Enter makes one task", async () => {
    const s = await setup({ by: "tag", tagId: LINKED });
    // `task.create` in a Tag group returns an effect's promise while the chunk has not loaded, and writes when it resolves.
    s.run.mockImplementationOnce(((id: "task.create", a: never) => Promise.resolve().then((): unknown => s.real(id, a)).then((o) => (o === "ran" ? { ok: true } : { ok: false, error: "cancelled" }))) as never);
    await userEvent.type(s.input, "Milk{Enter}");
    await expect.element(s.input).toHaveValue("");
    await expect.poll(() => titles(s.engine)).toEqual(["Milk"]);
    expect(s.run).toHaveBeenCalledTimes(1);
  });

  it("a late create that fails puts the text back", async () => {
    const s = await setup({ by: "tag", tagId: LINKED });
    s.run.mockImplementationOnce((() => Promise.resolve({ ok: false, error: "cancelled" })) as never);
    await userEvent.type(s.input, "Milk{Enter}");
    await expect.element(s.input).toHaveValue("Milk");
    expect(titles(s.engine)).toEqual([]);
  });

  it("keeps the text when the create is unavailable", async () => {
    const s = await setup({ by: "list", listId: "gone" });
    await userEvent.type(s.input, "Lost{Enter}");
    expect(s.run).toHaveBeenCalledWith("task.create", { title: "Lost", group: { by: "list", listId: "gone" } });
    await expect.element(s.input).toHaveValue("Lost");
    expect(titles(s.engine)).toEqual([]);
  });

  it("Esc closes without creating", async () => {
    const s = await setup();
    await userEvent.type(s.input, "Never mind{Escape}");
    expect(s.onclose).toHaveBeenCalledOnce();
    expect(titles(s.engine)).toEqual([]);
    // The blur that follows (the owner removes the field) neither creates nor closes twice.
    s.outside.focus();
    expect(s.onclose).toHaveBeenCalledOnce();
    expect(titles(s.engine)).toEqual([]);
  });

  it("blur creates when there is text, then closes", async () => {
    const s = await setup();
    await userEvent.type(s.input, "Water the plants");
    s.outside.focus();
    expect(titles(s.engine)).toEqual(["Water the plants"]);
    expect(s.onclose).toHaveBeenCalledOnce();
  });

  it("blur with an empty field closes without creating", async () => {
    const s = await setup();
    await userEvent.type(s.input, "   ");
    s.outside.focus();
    expect(s.onclose).toHaveBeenCalledOnce();
    expect(titles(s.engine)).toEqual([]);
    expect(s.run).not.toHaveBeenCalled();
  });

  it("inserts Russian text typed into it (no keymap is mounted here: shortcuts are e2e)", async () => {
    const s = await setup();
    await userEvent.type(s.input, "Купить хлеб");
    await expect.element(s.input).toHaveValue("Купить хлеб");
    expect(s.run).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    expect(titles(s.engine)).toEqual(["Купить хлеб"]);
  });

  it("a blur from a pointer press creates only once the press is over", async () => {
    const s = await setup();
    await userEvent.type(s.input, "Buy milk");
    s.outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    s.outside.focus();
    expect(titles(s.engine)).toEqual([]);
    expect(s.onclose).not.toHaveBeenCalled();
    s.outside.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    await new Promise((ok) => setTimeout(ok, 10));
    expect(titles(s.engine)).toEqual(["Buy milk"]);
    expect(s.onclose).toHaveBeenCalledOnce();
  });
});

