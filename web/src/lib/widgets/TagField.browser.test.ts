import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { ListKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry } from "../commands";
import { liveTagsOf } from "../model/tag";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { list, tag, task, taskTag } from "../../../test/sync-fixtures";
import TagField from "./TagField.svelte";

// The editor's tags (spec M2c §6.4): chips with ×, and a `+` that opens an inline combobox.

// Link ids are UUIDv5 of the pair, so tasks and tags need real UUIDs.
const T1 = "01900000-0000-7000-8000-000000000001";
const id = (n: number) => `01900000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`;
const HOME = id(1);
const WORK = id(2);
const WORKOUT = id(3);
const ERRANDS = id(4);

async function setup(links: string[] = [HOME]) {
  const engine = fakeEngine({
    reactive: true,
    lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox" })],
    tasks: [task(T1, { title: "T", listId: "l1" })],
    tags: [
      tag(HOME, { name: "home", color: "green" }),
      tag(WORK, { name: "work", color: "blue" }),
      tag(WORKOUT, { name: "Workout", color: "red" }),
      tag(ERRANDS, { name: "errands", color: "amber" }),
    ],
    taskTags: links.map((l) => taskTag(T1, l)),
  });
  const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(TagField, { props: { engine, commands, taskId: T1 } });
  return { engine, commands, run, screen };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function openField(s: Setup) {
  await userEvent.click(s.screen.getByRole("button", { name: "Add tag" }));
  const field = s.screen.getByRole("combobox", { name: "Add tag" });
  await expect.element(field).toHaveFocus();
  return field;
}

// Puts the field in a short scrolling box at `top`, as the editor's popover holds it.
function boxAt(s: Setup, top: string) {
  Object.assign(s.screen.container.style, { position: "fixed", left: "16px", top, width: "380px", height: "3rem", overflowY: "auto" });
}

const options = (s: Setup) =>
  [...s.screen.container.querySelectorAll('[role="option"]')].map((o) => o.textContent?.trim());

afterEach(() => {
  vi.restoreAllMocks();
});

describe("TagField", () => {
  it("shows the task's tags as chips and removes one with ×", async () => {
    const s = await setup();
    await expect.element(s.screen.getByText("home")).toBeVisible();
    await userEvent.click(s.screen.getByRole("button", { name: "Remove tag home" }));
    expect(s.run).toHaveBeenCalledWith("task.removeTag", { id: T1, tagId: HOME });
    await expect.element(s.screen.getByText("home")).not.toBeInTheDocument();
  });

  it("after a × the focus moves to the next chip's ×, then the previous one, then the +", async () => {
    // Chips are alphabetical: errands, home, work.
    const s = await setup([HOME, WORK, ERRANDS]);
    await userEvent.click(s.screen.getByRole("button", { name: "Remove tag home" }));
    await expect.element(s.screen.getByRole("button", { name: "Remove tag work" })).toHaveFocus();
    await userEvent.click(s.screen.getByRole("button", { name: "Remove tag work" }));
    await expect.element(s.screen.getByRole("button", { name: "Remove tag errands" })).toHaveFocus();
    await userEvent.click(s.screen.getByRole("button", { name: "Remove tag errands" }));
    await expect.element(s.screen.getByRole("button", { name: "Add tag" })).toHaveFocus();
  });

  it("filters the live tags not on the task, case-insensitively", async () => {
    const s = await setup();
    await openField(s);
    expect(options(s)).toEqual(["errands", "work", "Workout"]);
    await userEvent.keyboard("WO");
    // No live tag is named "WO": creating one is offered after the matches.
    expect(options(s)).toEqual(["work", "Workout", 'Create tag "WO"']);
    await userEvent.keyboard("{Backspace}{Backspace}home");
    // "home" is already on the task: nothing to pick, nothing to create.
    expect(options(s)).toEqual([]);
  });

  it("↑↓ move the active option and Enter adds it", async () => {
    const s = await setup();
    const field = await openField(s);
    await userEvent.keyboard("wo");
    await expect.element(s.screen.getByRole("option", { name: "work" })).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(s.screen.getByRole("option", { name: "Workout" })).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(s.screen.getByRole("option", { name: 'Create tag "wo"' })).toHaveAttribute("aria-selected", "true");
    // Wraps.
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(s.screen.getByRole("option", { name: "work" })).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowUp}{ArrowUp}{Enter}");
    expect(s.run).toHaveBeenCalledWith("task.addTag", { id: T1, tagId: WORKOUT });
    expect(liveTagsOf(s.engine, T1).map((t) => t.name)).toEqual(["home", "Workout"]);
    // The field stays open, emptied, for the next tag.
    await expect.element(field).toHaveValue("");
    await expect.element(field).toHaveFocus();
  });

  it("offers “Create tag \"x\"” for a new name and creates it on Enter", async () => {
    const s = await setup();
    await openField(s);
    await userEvent.keyboard("garden");
    expect(options(s)).toEqual(['Create tag "garden"']);
    await userEvent.keyboard("{Enter}");
    expect(s.run).toHaveBeenCalledWith("task.addTag", { id: T1, name: "garden" });
    expect(liveTagsOf(s.engine, T1).map((t) => t.name)).toEqual(["garden", "home"]);
  });

  it("ranks the exact match first, so Enter after the full name adds that tag", async () => {
    const s = await setup();
    s.engine.tags.set(id(5), tag(id(5), { name: "homework", color: "pink" }));
    await openField(s);
    await userEvent.keyboard("work");
    expect(options(s)).toEqual(["work", "homework", "Workout"]);
    await userEvent.keyboard("{Enter}");
    expect(s.run).toHaveBeenCalledWith("task.addTag", { id: T1, tagId: WORK });
  });

  it("does not offer to create a tag whose name a live tag has in another case", async () => {
    const s = await setup();
    await openField(s);
    await userEvent.keyboard("WORK");
    expect(options(s)).toEqual(["work", "Workout"]);
  });

  it("a space shows the inline error and Enter does nothing", async () => {
    const s = await setup();
    const field = await openField(s);
    await userEvent.keyboard("to do");
    await expect.element(s.screen.getByRole("alert")).toHaveTextContent("Tags cannot contain spaces");
    await expect.element(field).toHaveAttribute("aria-invalid", "true");
    expect(options(s)).toEqual([]);
    await userEvent.keyboard("{Enter}");
    expect(s.run.mock.calls.filter((c) => c[0] === "task.addTag")).toHaveLength(0);
  });

  it("floats the suggestions under the input, outside the box around it; a click adds and keeps the focus", async () => {
    const s = await setup();
    boxAt(s, "16px");
    const field = await openField(s);
    const list = s.screen.getByRole("listbox", { name: "Tags" }).element();
    await vi.waitFor(() => {
      expect(list.getBoundingClientRect().top).toBeGreaterThanOrEqual(field.element().getBoundingClientRect().bottom);
    });
    // The box does not clip it: the last option is what the pointer finds at its centre.
    const last = s.screen.getByRole("option", { name: "Workout" }).element();
    const r = last.getBoundingClientRect();
    expect(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('[role="option"]')).toBe(last);
    await userEvent.click(last);
    expect(s.run).toHaveBeenCalledWith("task.addTag", { id: T1, tagId: WORKOUT });
    await expect.element(field).toHaveFocus();
  });

  it("flips the suggestions above the input when there is no room below", async () => {
    const s = await setup();
    boxAt(s, `${window.innerHeight - 64}px`);
    const field = await openField(s);
    const list = s.screen.getByRole("listbox", { name: "Tags" }).element();
    await vi.waitFor(() => {
      expect(list.getBoundingClientRect().bottom).toBeLessThanOrEqual(field.element().getBoundingClientRect().top);
    });
  });

  it("Backspace in the empty field removes the last chip", async () => {
    const s = await setup();
    await openField(s);
    await userEvent.keyboard("{Backspace}");
    expect(s.run).toHaveBeenCalledWith("task.removeTag", { id: T1, tagId: HOME });
    expect(liveTagsOf(s.engine, T1)).toEqual([]);
  });

  it("Esc closes the field without reaching the layers around it", async () => {
    const s = await setup();
    // Like `ui/Popover`'s Esc listener: on the window, skipping what an inner layer handled.
    const outer = vi.fn((e: KeyboardEvent) => e.defaultPrevented);
    window.addEventListener("keydown", outer);
    try {
      await openField(s);
      await userEvent.keyboard("{Escape}");
      await expect.element(s.screen.getByRole("combobox", { name: "Add tag" })).not.toBeInTheDocument();
      await expect.element(s.screen.getByRole("button", { name: "Add tag" })).toHaveFocus();
      expect(outer.mock.results.every((r) => r.value === true)).toBe(true);
    } finally {
      window.removeEventListener("keydown", outer);
    }
  });
});
