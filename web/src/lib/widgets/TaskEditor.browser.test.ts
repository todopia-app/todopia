import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../ui/themes/christmas.css";
import { Op, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { COMPLETE_MS } from "../ui/motion";
import { loadDuplicate } from "../commands";
import { atWallTime, deviceZone, parseIsoDate } from "../core/time";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { entitlement, mut, reminders, repeating, tag, task, taskTag } from "../../../test/sync-fixtures";
import { fakeAccess } from "../../../test/commands-fixtures";
import { createAccess } from "../model/access.svelte";
import type * as EditorModule from "./editor";
import { calls, description, loadEditor, mod, saves, setup, sleep, typeInDescription, type Setup } from "../../../test/task-editor-harness";

describe("TaskEditor layout", () => {
  it("shows the breadcrumb of live ancestors under the bar and above the title in both compact and full modes", async () => {
    const tasks = [
      task("g", { title: "Q4", sortKey: "a" }),
      task("p", { title: "Launch", parentTaskId: "g", sortKey: "a" }),
      task("c", { title: "Pick one", parentTaskId: "p", sortKey: "a" }),
    ];

    for (const mode of ["compact", "full"] as const) {
      const s = await setup({ tasks, id: "c", mode });
      const nav = s.screen.getByRole("navigation", { name: "Parent tasks" });
      await expect.element(nav).toBeVisible();
      const navEl = nav.element();
      const barEl = s.screen.container.querySelector(".bar")!;
      const titleEl = s.screen.getByRole("textbox", { name: "Task title" }).element();

      // Breadcrumbs sit below the top bar and above the title, in an ordered list, root first.
      expect(barEl.compareDocumentPosition(navEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(navEl.compareDocumentPosition(titleEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect([...navEl.querySelectorAll("ol > li button")].map((b) => b.textContent?.trim())).toEqual(["Q4", "Launch"]);
      expect(navEl.querySelectorAll("svg").length).toBe(1);

      const crumbBtn = nav.getByRole("button", { name: "Launch" });
      await userEvent.click(crumbBtn);
      expect(s.onnavigate).toHaveBeenCalledExactlyOnceWith("p");

      if (mode === "full") {
        // Full has nothing to expand.
        expect(s.screen.container.querySelector('button[aria-label="Expand"]')).toBeNull();
      }
      await s.screen.unmount();
    }
  });

  it("gives an untitled ancestor an accessible breadcrumb label", async () => {
    const s = await setup({
      tasks: [
        task("p", { title: "", sortKey: "a" }),
        task("c", { title: "Pick one", parentTaskId: "p", sortKey: "a" }),
      ],
      id: "c",
    });
    const crumb = s.screen.getByRole("navigation", { name: "Parent tasks" }).getByRole("button", { name: "Untitled task" });
    await expect.element(crumb).toBeVisible();
    await userEvent.click(crumb);
    expect(s.onnavigate).toHaveBeenCalledExactlyOnceWith("p");
  });

  it("focuses the title on open only when the task has no title yet", async () => {
    const s = await setup({ tasks: [task("t1", { title: "", listId: "l1" })] });
    await expect.element(s.screen.getByRole("textbox", { name: "Task title" })).toHaveFocus();
  });

  it("moves no focus on the open of a titled task (owner, 2026-11-18: the opener keeps its keys, ⌫ deletes)", async () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    try {
      const s = await setup();
      const title = s.screen.getByRole("textbox", { name: "Task title" });
      await expect.element(title).toHaveValue("Buy a gift");
      await sleep(50);
      expect(document.activeElement).toBe(opener);
    } finally {
      opener.remove();
    }
  });

  it("focuses a titled task's title on an open for a rename (takeFocus \"title\": a task the sidebar hides, 2026-11-22)", async () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    try {
      const s = await setup({ takeFocus: "title" });
      const title = s.screen.getByRole("textbox", { name: "Task title" });
      await expect.element(title).toHaveValue("Buy a gift");
      await expect.element(title).toHaveFocus();
    } finally {
      opener.remove();
    }
  });

  it("runs a command from every chip and the checkbox", async () => {
    const s = await setup({ tags: [tag("g1", { name: "home", color: "green" })], taskTags: [taskTag("t1", "g1")] });

    await userEvent.click(s.screen.getByRole("button", { name: "List: Inbox" }));
    await expect.element(s.screen.getByRole("combobox", { name: "Filter lists…" })).toBeVisible();
    await userEvent.click(s.screen.getByRole("option", { name: "Work" }));
    expect(s.run).toHaveBeenCalledWith("task.move", expect.objectContaining({ id: "t1", listId: "l2", parentId: null }));

    await userEvent.click(s.screen.getByRole("button", { name: "Priority: None" }));
    await userEvent.click(s.screen.getByRole("menuitemradio", { name: "Priority: High" }));
    expect(s.run).toHaveBeenCalledWith("task.setPriority", { id: "t1", priority: 3 });
    await expect.element(s.screen.getByRole("button", { name: "Priority: High" })).toBeVisible();

    await userEvent.click(s.screen.getByRole("button", { name: "Remove tag home" }));
    expect(s.run).toHaveBeenCalledWith("task.removeTag", { id: "t1", tagId: "g1" });

    await userEvent.click(s.screen.getByRole("checkbox", { name: "Complete Buy a gift" }));
    expect(s.run).toHaveBeenCalledWith("task.toggleDone", { id: "t1" });
    expect(s.engine.tasks.get("t1")!.status).toBe(TaskStatus.DONE);
  });

  it("reads only without access (billing spec §5.4): title, description and subtasks take no input; Add tag opens the paywall", async () => {
    const s = await setup({
      tasks: [task("t1", { title: "Buy a gift", listId: "l1", descriptionMd: "Wrap it" }), task("c1", { title: "Card", listId: "l1", parentTaskId: "t1", sortKey: "a", status: TaskStatus.TODO })],
      access: fakeAccess({ canEdit: false }),
    });
    const title = s.screen.getByRole("textbox", { name: "Task title" });
    await expect.element(title).toHaveAttribute("readonly");
    await userEvent.type(title, " now{Enter}");
    expect(s.engine.tasks.get("t1")!.title).toBe("Buy a gift");
    // The description loads read-only (TipTap's `editable: false`).
    await expect.poll(() => s.screen.container.querySelector(".description .ProseMirror")?.getAttribute("contenteditable")).toBe("false");
    // The subtasks show, without the field to add one.
    await expect.element(s.screen.getByRole("button", { name: "Card" })).toBeVisible();
    expect(s.screen.container.querySelector('input[aria-label="Add subtask"]')).toBeNull();
    // A field that would open (Add tag) opens the paywall instead.
    await userEvent.click(s.screen.getByRole("button", { name: "Add tag" }));
    expect(s.screen.container.querySelector('input[aria-label="Add tag"]')).toBeNull();
    expect(s.run).toHaveBeenCalledWith("billing.open");
    expect(s.engine.calls).toHaveLength(0);
  });

  it("saves the title or the description being typed when access ends (billing spec §5.4): nothing typed is lost, then it reads only", async () => {
    for (const field of ["title", "description"] as const) {
      // A fake clock: the access timer fires at the end, as in a tab left open over the trial's last second (timers run
      // in real time meanwhile, so the editor works).
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
      const end = 10_000_000;
      let clock = end - 600_000;
      const access = createAccess({ entitlements: () => [entitlement({ accessUntil: timestampFromMs(end) })] }, () => clock);
      const s = await setup({ tasks: [task("t1", { title: "Buy a gift", listId: "l1", descriptionMd: "Wrap it" })], access });
      const title = s.screen.getByRole("textbox", { name: "Task title" });
      await description(s); // the description's chunk is in
      // The field keeps the focus: the title waits for its blur, the description for its pause.
      if (field === "title") await userEvent.type(title, " now");
      else await typeInDescription(s, " nicely");
      expect(s.engine.tasks.get("t1")!.title).toBe("Buy a gift");
      expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Wrap it");
      clock = end;
      vi.advanceTimersByTime(600_000);
      await expect.element(title).toHaveAttribute("readonly");
      if (field === "title") {
        await expect.poll(() => s.engine.tasks.get("t1")!.title).toBe("Buy a gift now");
        await expect.element(title).toHaveValue("Buy a gift now");
      } else {
        await expect.poll(() => s.engine.tasks.get("t1")!.descriptionMd).toBe("Wrap it nicely");
        await expect.poll(() => s.screen.container.querySelector(".description .ProseMirror")?.getAttribute("contenteditable")).toBe("false");
      }
      // Saved, not refused: no paywall.
      expect(s.run).not.toHaveBeenCalledWith("billing.open");
      access.dispose();
      await s.screen.unmount();
      vi.useRealTimers();
    }
  });

  it("opens the date panel without access, readable: the times take no input, the repeat and the reminders show, Custom… opens the paywall (billing spec §5.4)", async () => {
    const startAt = atWallTime(parseIsoDate("2026-11-16"), 9 * 60, deviceZone());
    const t = repeating("t1", "FREQ=WEEKLY;BYDAY=MO,WE", { kind: "timed", startAt, endAt: startAt.add({ hours: 1 }), tz: deviceZone() }, { title: "Standup", listId: "l1", reminders: reminders("b15") });
    const s = await setup({ tasks: [t], access: fakeAccess({ canEdit: false }) });
    const chip = s.screen.getByRole("button", { name: /^Schedule:/ });
    await userEvent.click(chip);
    await expect.element(chip).toHaveAttribute("aria-expanded", "true");
    // The times show and take no input; their lists do not open.
    const starts = s.screen.getByRole("combobox", { name: "Starts" });
    await expect.element(starts).toHaveAttribute("readonly");
    await expect.element(s.screen.getByRole("combobox", { name: "Ends" })).toHaveAttribute("readonly");
    await userEvent.click(starts);
    await expect.element(starts).toHaveAttribute("aria-expanded", "false");
    // The repeat reads: which weekdays, the interval (read-only), the end and the mode.
    await expect.element(s.screen.getByRole("button", { name: "Monday" })).toHaveAttribute("aria-pressed", "true");
    await expect.element(s.screen.getByRole("button", { name: "Wednesday" })).toHaveAttribute("aria-pressed", "true");
    await expect.element(s.screen.getByRole("spinbutton", { name: "Repeat every" })).toHaveAttribute("readonly");
    await expect.element(s.screen.getByRole("radiogroup", { name: "Repeat from" })).toBeVisible();
    // The reminders read; the custom form does not open, the paywall does.
    await expect.element(s.screen.getByRole("button", { name: /^Remove reminder:/ })).toBeVisible();
    s.run.mockClear();
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Custom…" }));
    expect(s.run).toHaveBeenCalledWith("billing.open");
    expect(s.screen.container.ownerDocument.querySelector('input[aria-label="Amount"]')).toBeNull();
    // A pick is a refused run: the weekday stays as it was.
    await userEvent.click(s.screen.getByRole("button", { name: "Friday" }));
    await expect.element(s.screen.getByRole("button", { name: "Friday" })).toHaveAttribute("aria-pressed", "false");
    expect(s.engine.calls).toHaveLength(0);
    expect(s.engine.tasks.get("t1")!.rrule).toBe("FREQ=WEEKLY;BYDAY=MO,WE");
  });

  it("hides Edit title on a title with links without access (billing spec §5.4)", async () => {
    const s = await setup({ tasks: [task("t1", { title: "Read https://example.com", listId: "l1" })], access: fakeAccess({ canEdit: false }) });
    await expect.element(s.screen.getByRole("link", { name: /example\.com/ })).toBeVisible();
    expect(s.screen.container.querySelector('button[aria-label="Edit title"]')).toBeNull();
  });

  it("renames on Enter in the title", async () => {
    const s = await setup();
    const title = s.screen.getByRole("textbox", { name: "Task title" });
    await userEvent.clear(title);
    await userEvent.type(title, "Buy flowers{Enter}");
    expect(s.run).toHaveBeenCalledWith("task.rename", { id: "t1", title: "Buy flowers" });
    expect(s.engine.tasks.get("t1")!.title).toBe("Buy flowers");
    await expect.element(title).toHaveValue("Buy flowers");
    await expect.element(title).not.toHaveFocus(); // Enter ends the edit and gives up focus (e628f48)
  });

  it("shows the stored, normalised title after Enter", async () => {
    const s = await setup();
    const title = s.screen.getByRole("textbox", { name: "Task title" });
    await userEvent.clear(title);
    await userEvent.type(title, "  Buy flowers   {Enter}");
    expect(s.engine.tasks.get("t1")!.title).toBe("Buy flowers");
    await expect.element(title).toHaveValue("Buy flowers");
    await expect.element(title).not.toHaveFocus();
  });

  it("a remote rename shows in the untouched focused title, and blur does not write the old one back", async () => {
    const s = await setup();
    const title = s.screen.getByRole("textbox", { name: "Task title" });
    await expect.element(title).toHaveValue("Buy a gift");
    (title.element() as HTMLElement).focus();
    s.engine.mutate([mut("x1", Op.UPDATE, "t1", { task: { title: "Remote title" }, paths: ["title"] })]);
    await expect.element(title).toHaveValue("Remote title");
    (title.element() as HTMLElement).blur();
    expect(calls(s, "task.rename")).toHaveLength(0);
    expect(s.engine.tasks.get("t1")!.title).toBe("Remote title");
  });

  it("an edited title keeps the typed text over a remote rename and saves it on blur", async () => {
    const s = await setup();
    const title = s.screen.getByRole("textbox", { name: "Task title" });
    await userEvent.type(title, " now");
    s.engine.mutate([mut("x1", Op.UPDATE, "t1", { task: { title: "Remote title" }, paths: ["title"] })]);
    await sleep(50);
    await expect.element(title).toHaveValue("Buy a gift now");
    (title.element() as HTMLElement).blur();
    expect(s.run).toHaveBeenCalledWith("task.rename", { id: "t1", title: "Buy a gift now" });
    expect(s.engine.tasks.get("t1")!.title).toBe("Buy a gift now");
  });

  it("opens the row's command menu from ⋯", async () => {
    const s = await setup();
    await userEvent.click(s.screen.getByRole("button", { name: "More actions" }));
    // The editor's task is the subject (ADR 0015): its keys show as hints, out of the names.
    await expect.element(s.screen.getByRole("menuitem", { name: "Delete task", exact: true })).toHaveAttribute("aria-keyshortcuts", expect.stringMatching(/^(Backspace|Delete)$/));
    await expect.element(s.screen.getByRole("menuitem", { name: "Move to list…" })).toBeVisible();
  });

  it("on a won't-do task the bar's box is the ✕ named Reopen <title>, its ⋯ lists Reopen; the box reopens it (Won't do 2026-11-22)", async () => {
    const s = await setup({ tasks: [task("t1", { title: "Buy a gift", listId: "l1", status: TaskStatus.WONT_DO })] });
    const box = s.screen.getByRole("checkbox", { name: "Reopen Buy a gift" });
    await expect.element(box).toBeChecked();
    expect((box.element() as HTMLInputElement).dataset.mark).toBe("cross");
    await userEvent.click(s.screen.getByRole("button", { name: "More actions" }));
    await expect.element(s.screen.getByRole("menuitem", { name: "Reopen", exact: true })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(box);
    expect(s.run).toHaveBeenCalledWith("task.toggleDone", { id: "t1" });
    expect(s.engine.tasks.get("t1")!.status).toBe(TaskStatus.TODO);
    await expect.element(s.screen.getByRole("checkbox", { name: "Complete Buy a gift" })).not.toBeChecked();
  });

  it("expands from ⤢ and from mod+Enter", async () => {
    const s = await setup();
    await userEvent.click(s.screen.getByRole("button", { name: "Expand" }));
    expect(calls(s, "task.expandEditor")).toHaveLength(1);

    s.ctx.ui.openEditor({ id: "t1", mode: "compact" });
    await userEvent.click(s.screen.getByRole("textbox", { name: "Task title" }));
    await userEvent.keyboard(`{${mod}>}{Enter}{/${mod}}`);
    expect(calls(s, "task.expandEditor")).toHaveLength(2);
  });

  it("expands from mod+Enter inside the description (not a hard break)", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "Text" })] });
    await typeInDescription(s, `{${mod}>}{Enter}{/${mod}}`);
    expect(calls(s, "task.expandEditor")).toHaveLength(1);
    expect((await description(s)).querySelector("br")).toBeNull();
  });

  it("renders nothing for a trashed task", async () => {
    const s = await setup({ tasks: [task("t1", { title: "Gone", deletedAt: { seconds: 1n, nanos: 0 } as never })] });
    expect(s.screen.container.querySelector('textarea')).toBeNull();
  });
});

describe("TaskEditor undo and redo (spec §6.5)", () => {
  // The host puts the editor in a `role=dialog` (a Popover, or a modal `Dialog` where Shell drops
  // every shortcut): the editor itself routes `mod+z` / `shift+mod+z` to the app's history.
  for (const mode of ["compact", "full"] as const) {
    it(`${mode}: mod+z and shift+mod+z on a non-field control undo and redo the last command`, async () => {
      const s = await setup({ mode });
      s.screen.container.setAttribute("role", "dialog");
      if (mode === "full") s.screen.container.setAttribute("aria-modal", "true");
      const box = s.screen.getByRole("checkbox", { name: "Complete Buy a gift" });
      await userEvent.click(box);
      expect(s.engine.tasks.get("t1")!.status).toBe(TaskStatus.DONE);
      const chip = s.screen.getByRole("button", { name: "Priority: None" });
      (chip.element() as HTMLElement).focus();
      await expect.element(chip).toHaveFocus();

      await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
      expect(s.engine.tasks.get("t1")!.status).not.toBe(TaskStatus.DONE);
      await userEvent.keyboard(`{${mod}>}{Shift>}z{/Shift}{/${mod}}`);
      expect(s.engine.tasks.get("t1")!.status).toBe(TaskStatus.DONE);
    });

    it(`${mode}: mod+z in the title is the field's own undo, not the app's`, async () => {
      const s = await setup({ mode });
      s.screen.container.setAttribute("role", "dialog");
      await userEvent.click(s.screen.getByRole("checkbox", { name: "Complete Buy a gift" }));
      expect(s.engine.tasks.get("t1")!.status).toBe(TaskStatus.DONE);
      await userEvent.click(s.screen.getByRole("textbox", { name: "Task title" }));
      await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
      expect(s.engine.tasks.get("t1")!.status).toBe(TaskStatus.DONE);
    });
  }

  it("other shortcuts are not routed by the editor", async () => {
    const s = await setup({ mode: "full" });
    s.screen.container.setAttribute("role", "dialog");
    await userEvent.click(s.screen.getByRole("checkbox", { name: "Complete Buy a gift" }));
    await userEvent.keyboard("c");
    expect(calls(s, "task.new")).toHaveLength(0);
  });
});

describe("TaskEditor ⌘D (duplicate tasks spec §5.4)", () => {
  // The copy step is a lazy chunk preloaded at idle (O1 = B): landed here, as after the preload; the run still awaits it.
  beforeAll(() => loadDuplicate());
  /** The tasks the editor's ⌘D created (ids not in `before`). */
  const copies = (s: Setup, before: readonly string[]) => [...s.engine.tasks.values()].filter((t) => !before.includes(t.id));
  /** The steps applied, in order: a CREATE step is the copy, else the field its UPDATE of t1 writes. */
  const steps = (s: Setup) => s.engine.calls.map((c) => (c.some((m) => m.op === Op.CREATE) ? "copy" : c.find((m) => m.id === "t1")?.mask?.paths.join(",")));

  it("⌘D in the description field copies the text typed 200 ms ago", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "Hello", listId: "l1", status: TaskStatus.TODO })] });
    await typeInDescription(s, " world");
    await sleep(200);
    await userEvent.keyboard(`{${mod}>}d{/${mod}}`);
    await expect.poll(() => copies(s, ["t1"]).length).toBe(1);
    expect(copies(s, ["t1"])[0]!.descriptionMd).toBe("Hello world");
    // The original's save ran first (its typing session's one step), then the copy.
    expect(steps(s)).toEqual(["description_md", "copy"]);
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Hello world");
  });

  it("⌘D with a title being typed commits it before the copy", async () => {
    const s = await setup();
    const title = s.screen.getByRole("textbox", { name: "Task title" });
    await userEvent.clear(title);
    await userEvent.type(title, "Buy flowers");
    await userEvent.keyboard(`{${mod}>}d{/${mod}}`);
    await expect.poll(() => copies(s, ["t1"]).length).toBe(1);
    expect(steps(s)).toEqual(["title", "copy"]);
    expect(s.engine.tasks.get("t1")!.title).toBe("Buy flowers");
    expect(copies(s, ["t1"])[0]!.title).toBe("Buy flowers");
  });

  it("⌘D in the full editor duplicates and re-targets it", async () => {
    const s = await setup({ mode: "full" });
    // The host's modal dialog, where Shell drops every shortcut but ⌘K: the editor routes ⌘D itself.
    s.screen.container.setAttribute("role", "dialog");
    s.screen.container.setAttribute("aria-modal", "true");
    const chip = s.screen.getByRole("button", { name: "Priority: None" });
    (chip.element() as HTMLElement).focus();
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    await userEvent.keyboard(`{${mod}>}d{/${mod}}`);
    window.removeEventListener("keydown", outside);
    await expect.poll(() => copies(s, ["t1"]).length).toBe(1);
    const [copy] = copies(s, ["t1"]);
    expect(s.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: copy!.id, mode: "full", focus: false });
    // Handled here: the key reaches no handler outside the editor (Shell would run it a second time).
    expect(outside.mock.calls.filter(([e]) => (e as KeyboardEvent).key === "d")).toHaveLength(0);
  });
});

describe("TaskEditor description", () => {
  it("writes nothing when a description TipTap did not write is opened and closed (Review Focus 1)", async () => {
    const foreign = "Title\n=====\n\n* one\n* two\n\nline with trailing spaces   \nnext\n";
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: foreign })] });
    await description(s);
    // Focus in and out without typing, then close.
    await userEvent.click(await description(s));
    await userEvent.click(s.screen.getByRole("textbox", { name: "Task title" }));
    await userEvent.keyboard("{Escape}");
    expect(calls(s, "task.closeEditor")).toHaveLength(1);
    expect(saves(s)).toHaveLength(0);
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe(foreign);
  });

  it("saves once after a 1 s pause in typing, with the session key", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "Hello" })] });
    await typeInDescription(s, " world");
    expect(saves(s)).toHaveLength(0);
    await expect.poll(() => saves(s).length, { timeout: 3000 }).toBe(1);
    const [, args] = saves(s)[0]!;
    expect(args).toEqual({ id: "t1", md: "Hello world", session: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Hello world");

    // A second pause in the same session: the same key (ADR 0008 merges them into one undo step).
    await typeInDescription(s, "!");
    await expect.poll(() => saves(s).length, { timeout: 3000 }).toBe(2);
    expect((saves(s)[1]![1] as { session: string }).session).toBe((args as { session: string }).session);
    s.commands.undo();
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Hello");
  });

  it("flush() within the pause saves at once, and the pause then writes nothing more (Review Focus 2)", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "Hello" })] });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    await typeInDescription(s, " now");
    s.screen.component.flush();
    expect(saves(s)).toHaveLength(1);
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Hello now");
    vi.advanceTimersByTime(1300);
    expect(saves(s)).toHaveLength(1);
    vi.useRealTimers();
  });

  it("× (full, a phone's sheet) and Esc flush before closing", async () => {
    await page.viewport(390, 800);
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "A" })], mode: "full" });
    await typeInDescription(s, "b");
    await userEvent.click(s.screen.getByRole("button", { name: "Close" }));
    expect(saves(s)).toHaveLength(1);
    const order = s.run.mock.calls.map((c) => c[0]).filter((c) => c === "task.setDescription" || c === "task.closeEditor");
    expect(order).toEqual(["task.setDescription", "task.closeEditor"]);

    await typeInDescription(s, "c");
    await userEvent.keyboard("{Escape}");
    expect(saves(s)).toHaveLength(2);
    expect(calls(s, "task.closeEditor")).toHaveLength(2);
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Abc");
  });

  it("saves on blur", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "A" })] });
    await typeInDescription(s, "b");
    await userEvent.click(s.screen.getByRole("textbox", { name: "Task title" }));
    await expect.poll(() => saves(s).length, { timeout: 500 }).toBe(1);
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Ab");
  });

  it("over 100 KB shows “Description is too long” and saves nothing", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "a".repeat(100 * 1024) })] });
    await typeInDescription(s, "b");
    await userEvent.click(s.screen.getByRole("textbox", { name: "Task title" }));
    await expect.element(s.screen.getByRole("alert")).toHaveTextContent("Description is too long");
    expect(saves(s)).toHaveLength(0);
  });

  it("reloads an external change while unfocused and keeps the local text while focused", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "Old" })] });
    const el = await description(s);
    s.engine.mutate([mut("x1", Op.UPDATE, "t1", { task: { descriptionMd: "Remote" }, paths: ["description_md"] })]);
    await expect.poll(() => el.textContent).toBe("Remote");

    await typeInDescription(s, " mine");
    s.engine.mutate([mut("x2", Op.UPDATE, "t1", { task: { descriptionMd: "Remote again" }, paths: ["description_md"] })]);
    await sleep(50);
    expect(el.textContent).toBe("Remote mine");
    // The local text wins on the next trigger (field-level last-writer-wins).
    await userEvent.click(s.screen.getByRole("textbox", { name: "Task title" }));
    await expect.poll(() => s.engine.tasks.get("t1")!.descriptionMd).toBe("Remote mine");
    expect(saves(s)).toHaveLength(1);
  });

  it("an external reload clears the description's own undo history", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "Old" })] });
    const el = await description(s);
    await typeInDescription(s, "x");
    await userEvent.click(s.screen.getByRole("textbox", { name: "Task title" }));
    await expect.poll(() => saves(s).length).toBe(1);
    // TipTap's back-reference on its DOM (a value import of @tiptap/* is the editor chunk's alone,
    // so `undoDepth` is asserted in markdown.browser.test.ts; `can().undo()` is false at depth 0).
    const canUndo = () => (el as TiptapEditorHTMLElement).editor!.can().undo();
    expect(canUndo()).toBe(true);
    s.engine.mutate([mut("x1", Op.UPDATE, "t1", { task: { descriptionMd: "Remote" }, paths: ["description_md"] })]);
    await expect.poll(() => el.textContent).toBe("Remote");
    expect(canUndo()).toBe(false);
    await userEvent.click(el);
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    expect(el.textContent).toBe("Remote");
  });

  it("saves from the engine's hide hook (pagehide / visibilitychange to hidden, ADR 0010), for the mount's lifetime", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "A" })] });
    expect(s.engine.hideHooks()).toBe(1);
    await typeInDescription(s, "b");
    s.engine.hide();
    expect(saves(s)).toHaveLength(1);
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Ab");
    // Nothing edited since: a second hide writes nothing.
    s.engine.hide();
    expect(saves(s)).toHaveLength(1);
    await s.screen.unmount();
    expect(s.engine.hideHooks()).toBe(0);
  });

  it("the hide hook also commits a title being typed (the page may be going away)", async () => {
    const s = await setup();
    const title = s.screen.getByRole("textbox", { name: "Task title" });
    await expect.element(title).toHaveValue("Buy a gift");
    const el = title.element() as HTMLTextAreaElement;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    await userEvent.keyboard(" today");
    s.engine.hide();
    expect(calls(s, "task.rename")).toEqual([["task.rename", { id: "t1", title: "Buy a gift today" }]]);
    expect(s.engine.tasks.get("t1")!.title).toBe("Buy a gift today");
    s.engine.hide(); // nothing edited since
    expect(calls(s, "task.rename")).toHaveLength(1);
  });

  it("has no page hide listeners of its own", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const addDoc = vi.spyOn(document, "addEventListener");
    await setup();
    const hideEvents = [...add.mock.calls, ...addDoc.mock.calls].filter(([t]) => t === "pagehide" || t === "visibilitychange");
    expect(hideEvents).toEqual([]);
  });

  it("a Tab the description uses (nesting a list item) does not reach the layers around it", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "- one\n- two" })] });
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    try {
      await typeInDescription(s, "{Tab}");
      const el = await description(s);
      await expect.poll(() => el.querySelector("li li")).not.toBeNull();
      expect(outer.mock.calls.filter(([e]) => (e as KeyboardEvent).key === "Tab")).toHaveLength(0);
    } finally {
      window.removeEventListener("keydown", outer);
    }
  });

  it.each([["empty", ""], ["a line", "Buy milk"]])("the description (%s) is as tall before its editor's chunk comes as after: the popover does not jump", async (_, descriptionMd) => {
    let resolve!: (m: Awaited<ReturnType<typeof loadEditor>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof loadEditor>>>((r) => (resolve = r));
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd })], loadEditor: () => pending });
    document.querySelectorAll<HTMLElement>(".editor *").forEach((el) => (el.style.boxSizing = "border-box")); // as the app's reset
    const height = () => document.querySelector(".editor")!.getBoundingClientRect().height;
    const before = height();
    resolve(await loadEditor());
    await description(s);
    expect(height()).toBeCloseTo(before, 1);
    s.screen.unmount();
  });

  it("shows the markdown read-only until the chunk resolves", async () => {
    let resolve!: (m: typeof EditorModule) => void;
    const pending = new Promise<typeof EditorModule>((r) => (resolve = r));
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "Hello **world**" })], loadEditor: () => pending });
    await expect.element(s.screen.getByText("Hello **world**")).toBeVisible();
    expect(s.screen.container.querySelector('[contenteditable="true"]')).toBeNull();
    resolve(await loadEditor());
    const el = await description(s);
    expect(el.querySelector("strong")?.textContent).toBe("world");
    expect(s.screen.container.textContent).not.toContain("**");
  });

  it("the / menu lists the block types and turns the line into the chosen one", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "" })] });
    await typeInDescription(s, "/");
    const menu = s.screen.getByRole("listbox", { name: "Insert block" });
    await expect.element(menu).toBeVisible();
    const names = [...menu.element().querySelectorAll('[role="option"]')].map((o) => o.textContent?.trim());
    expect(names).toEqual([
      "Heading 1",
      "Heading 2",
      "Heading 3",
      "Bulleted list",
      "Numbered list",
      "Checklist",
      "Quote",
      "Code block",
      "Divider",
      "Table",
    ]);

    await userEvent.keyboard("check");
    await expect.poll(() => menu.element().querySelectorAll('[role="option"]').length).toBe(1);
    await userEvent.keyboard("{Enter}");
    const el = await description(s);
    await expect.poll(() => el.querySelector('ul[data-type="taskList"]')).not.toBeNull();
    expect(el.textContent).not.toContain("/check");
  });

  it("/table inserts a 3 × 3 table; inside it the / menu lists the table's items", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "" })] });
    await typeInDescription(s, "/table");
    const menu = s.screen.getByRole("listbox", { name: "Insert block" });
    await expect.poll(() => menu.element().querySelectorAll('[role="option"]').length).toBe(1);
    await userEvent.keyboard("{Enter}");
    // The table chunk may load now, and the field is rebuilt with it: the field is found again.
    await expect.poll(() => s.screen.container.querySelectorAll("th").length).toBe(3);
    const el = await description(s);
    expect(el.querySelectorAll("td").length).toBe(6);
    await expect.poll(() => el.contains(document.activeElement)).toBe(true);
    expect(el.textContent).not.toContain("/table");
    // The caret is in the first header cell.
    await userEvent.keyboard("Name");
    expect(el.querySelector("th")!.textContent).toBe("Name");

    await userEvent.keyboard("{Tab}/");
    await expect.element(menu).toBeVisible();
    const names = [...menu.element().querySelectorAll('[role="option"]')].map((o) => o.textContent?.trim());
    expect(names).toEqual([
      "Add row above",
      "Add row below",
      "Add column left",
      "Add column right",
      "Delete row",
      "Delete column",
      "Delete table",
    ]);
    await userEvent.keyboard("right");
    await expect.poll(() => menu.element().querySelectorAll('[role="option"]').length).toBe(1);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => el.querySelectorAll("th").length).toBe(4);
    expect(el.textContent).not.toContain("/right");
  });

  it("the field names the / menu and its active option (aria-activedescendant)", async () => {
    const s = await setup({ tasks: [task("t1", { title: "T", descriptionMd: "" })] });
    await typeInDescription(s, "/");
    const el = await description(s);
    const menu = s.screen.getByRole("listbox", { name: "Insert block" });
    await expect.element(menu).toBeVisible();
    const selected = () => menu.element().querySelector('[aria-selected="true"]')!;
    expect(el.getAttribute("aria-controls")).toBe(menu.element().id);
    expect(el.getAttribute("aria-autocomplete")).toBe("list");
    expect(el.getAttribute("aria-activedescendant")).toBe(selected().id);
    expect(selected().textContent?.trim()).toBe("Heading 1");

    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => selected().textContent?.trim()).toBe("Heading 2");
    expect(el.getAttribute("aria-activedescendant")).toBe(selected().id);
    expect(document.getElementById(el.getAttribute("aria-activedescendant")!)).toBe(selected());

    await userEvent.keyboard("{Escape}");
    await expect.element(menu).not.toBeInTheDocument();
    expect(el.hasAttribute("aria-activedescendant")).toBe(false);
    expect(el.hasAttribute("aria-controls")).toBe(false);
  });
});

describe("TaskEditor title links (spec 2026-12-02-task-links-design.md)", () => {
  const TICKTICK_TITLE = "[Millco — Design Engineer & Product Partner\\. Copenhagen & Remote](https://bymillco.com/)";
  const CLEAN_TITLE = "Millco — Design Engineer & Product Partner. Copenhagen & Remote";

  it("renders a TickTick markdown link title as a clickable external link, with clean checkbox label and breadcrumbs", async () => {
    const s = await setup({
      tasks: [
        task("p", { title: TICKTICK_TITLE, sortKey: "a" }),
        task("c", { title: "Check [Docs](https://example.com/docs) today", parentTaskId: "p", sortKey: "a" }),
      ],
      id: "c",
      mode: "full",
    });

    // Breadcrumb shows clean unescaped title.
    const crumb = s.screen.getByRole("navigation", { name: "Parent tasks" }).getByRole("button", { name: CLEAN_TITLE });
    await expect.element(crumb).toBeVisible();

    // Checkbox accessible name shows clean title without raw markdown.
    await expect.element(s.screen.getByRole("checkbox", { name: "Complete Check Docs today" })).toBeVisible();

    // Title renders inline link view (no textarea while unfocused).
    expect(s.screen.container.querySelector("textarea.title")).toBeNull();
    const link = s.screen.container.querySelector<HTMLAnchorElement>(".title-view a.title-link")!;
    expect(link).not.toBeNull();
    expect(link.textContent?.trim()).toBe("Docs");
    expect(link.getAttribute("href")).toBe("https://example.com/docs");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");

    // Clicking the link does not enter edit mode (prevent native navigation in test).
    let prevented = false;
    link.addEventListener("click", (e) => {
      prevented = true;
      e.preventDefault();
    });
    await userEvent.click(link);
    expect(prevented).toBe(true);
    expect(s.screen.container.querySelector("textarea.title")).toBeNull();
  });

  it("edits a full-link title via the Edit title button, commits on Enter, and cancels on Escape", async () => {
    const s = await setup({ tasks: [task("t1", { title: TICKTICK_TITLE })] });
    const link = s.screen.container.querySelector<HTMLAnchorElement>(".title-view a.title-link")!;
    expect(link.textContent?.trim()).toBe(CLEAN_TITLE);
    expect(link.getAttribute("href")).toBe("https://bymillco.com/");

    // Clicking the edit button opens textarea with the raw markdown focused.
    await userEvent.click(s.screen.getByRole("button", { name: "Edit title" }));
    const field = s.screen.getByRole("textbox", { name: "Task title" });
    await expect.element(field).toHaveValue(TICKTICK_TITLE);
    await expect.element(field).toHaveFocus();

    // Typing and pressing Escape reverts to original title and exits edit mode without closing the editor.
    await userEvent.type(field, " extra");
    await userEvent.keyboard("{Escape}");
    expect(s.run).not.toHaveBeenCalledWith("task.closeEditor");
    expect(s.screen.container.querySelector("textarea.title")).toBeNull();
    expect(s.screen.container.querySelector<HTMLAnchorElement>(".title-view a.title-link")?.textContent?.trim()).toBe(CLEAN_TITLE);

    // Edit again and commit a new link on Enter.
    await userEvent.click(s.screen.getByRole("button", { name: "Edit title" }));
    const field2 = s.screen.getByRole("textbox", { name: "Task title" });
    await userEvent.fill(field2, "Visit [Todopia](https://todopia.app)");
    await userEvent.keyboard("{Enter}");
    expect(s.engine.tasks.get("t1")!.title).toBe("Visit [Todopia](https://todopia.app)");
    expect(s.screen.container.querySelector("textarea.title")).toBeNull();
    const updated = s.screen.container.querySelector<HTMLAnchorElement>(".title-view a.title-link")!;
    expect(updated.textContent?.trim()).toBe("Todopia");
    expect(updated.getAttribute("href")).toBe("https://todopia.app");
  });

  it("switches to edit mode when clicking non-link text in a mixed title, or when opened with takeFocus=\"title\"", async () => {
    const s = await setup({ tasks: [task("t1", { title: "Read [Spec](https://example.com) soon" })] });
    const textWrap = s.screen.container.querySelector<HTMLElement>(".title-view")!;
    // Click near the left edge on "Read " (non-link text).
    const box = textWrap.getBoundingClientRect();
    textWrap.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: box.left + 4, clientY: box.top + 4 }));
    await expect.element(s.screen.getByRole("textbox", { name: "Task title" })).toHaveFocus();
    await s.screen.unmount();

    // `takeFocus: "title"` (⋯ → Rename) opens directly in textarea edit mode even for a link title.
    const renamed = await setup({ tasks: [task("t1", { title: TICKTICK_TITLE })], takeFocus: "title" });
    const field = renamed.screen.getByRole("textbox", { name: "Task title" });
    await expect.element(field).toHaveValue(TICKTICK_TITLE);
    await expect.element(field).toHaveFocus();
  });

  it("resets edit mode when re-targeted to another link task and keeps unsafe schemes as plain textarea", async () => {
    const s = await setup({
      tasks: [
        task("t1", { title: "[One](https://one.example)" }),
        task("t2", { title: "[Two](https://two.example)" }),
        task("t3", { title: "[Bad](javascript:alert(1))" }),
      ],
      id: "t1",
    });
    await userEvent.click(s.screen.getByRole("button", { name: "Edit title" }));
    await expect.element(s.screen.getByRole("textbox", { name: "Task title" })).toHaveFocus();

    await s.screen.rerender({ id: "t2" });
    expect(s.screen.container.querySelector("textarea.title")).toBeNull();
    expect(s.screen.container.querySelector<HTMLAnchorElement>(".title-view a.title-link")?.textContent?.trim()).toBe("Two");

    // Unsafe scheme is never rendered as a link: stays normal textarea.
    await s.screen.rerender({ id: "t3" });
    expect(s.screen.container.querySelector(".title-view")).toBeNull();
    await expect.element(s.screen.getByRole("textbox", { name: "Task title" })).toHaveValue("[Bad](javascript:alert(1))");
  });
});

describe("TaskEditor checkbox completion moment on re-target", () => {
  it("re-targeting from an open task to an already-completed task plays no completion moment (default and Christmas themes)", async () => {
    await import("../ui/moments"); // cached so a themed moment would spawn immediately if triggered
    const root = document.documentElement;
    const before = root.dataset.theme;
    const tasks = [
      task("t1", { title: "Open task", listId: "l1", status: TaskStatus.TODO }),
      task("t2", { title: "Done task", listId: "l1", status: TaskStatus.DONE }),
    ];
    try {
      for (const theme of [undefined, "christmas"] as const) {
        if (theme === undefined) delete root.dataset.theme;
        else root.dataset.theme = theme;
        for (const stale of document.querySelectorAll(".tp-moment")) stale.remove();

        const s = await setup({ tasks, id: "t1" });
        const boxBefore = s.screen.getByRole("checkbox", { name: "Complete Open task" }).element() as HTMLInputElement;
        expect(boxBefore.checked).toBe(false);

        await s.screen.rerender({ id: "t2" });
        const boxAfter = s.screen.getByRole("checkbox", { name: "Mark Done task as not done" }).element() as HTMLInputElement;
        const label = boxAfter.closest("label")!;
        expect(boxAfter.checked).toBe(true);
        await sleep(50);
        expect(label.classList.contains("completing")).toBe(false);
        expect(label.querySelectorAll(".ray")).toHaveLength(0);
        expect(document.querySelectorAll(".tp-moment")).toHaveLength(0);

        await s.screen.unmount();
      }
    } finally {
      if (before === undefined) delete root.dataset.theme;
      else root.dataset.theme = before;
      await sleep(COMPLETE_MS + 50);
    }
  });

  it("completing the open task still plays the moment, and re-targeting mid-moment resets the checkbox", async () => {
    await import("../ui/moments");
    const root = document.documentElement;
    const before = root.dataset.theme;
    root.dataset.theme = "christmas";
    for (const stale of document.querySelectorAll(".tp-moment")) stale.remove();
    try {
      const s = await setup({
        tasks: [
          task("t1", { title: "Open task", listId: "l1", status: TaskStatus.TODO }),
          task("t2", { title: "Another open task", listId: "l1", status: TaskStatus.TODO }),
        ],
        id: "t1",
      });
      const box = s.screen.getByRole("checkbox", { name: "Complete Open task" });
      const label = box.element().closest("label")!;
      await userEvent.click(box);
      expect(label.classList.contains("completing")).toBe(true);
      await expect.poll(() => document.querySelectorAll(".tp-moment.tp-snowball").length).toBe(1);

      await s.screen.rerender({ id: "t2" });
      const next = s.screen.getByRole("checkbox", { name: "Complete Another open task" }).element() as HTMLInputElement;
      expect(next.checked).toBe(false);
      expect(next.closest("label")!.classList.contains("completing")).toBe(false);

      await s.screen.unmount();
    } finally {
      if (before === undefined) delete root.dataset.theme;
      else root.dataset.theme = before;
      await sleep(COMPLETE_MS + 50);
    }
  });
});


