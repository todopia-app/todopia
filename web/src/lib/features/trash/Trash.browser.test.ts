import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { ListKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, loadRareSteps } from "../../commands";
import { fakeContext, fakeEngine, type FakeContext } from "../../../../test/commands-fixtures";
import { goal, goalCheckin, list, tag, task, ts } from "../../../../test/sync-fixtures";
import Trash from "./Trash.svelte";

// The trash panel (M5a spec §7, A19-A25): a fake engine (reactive) and the real commands. Entries,
// the header, "Empty trash", Restore disabled for a nested entry, the keys of A25, focus survival.

const DAY = 86_400_000;
const gone = (batch: string, days: number) => ({ deletedAt: ts(Date.now() - days * DAY), trashBatchId: batch });

/**
 * Newest first: the tag "urgent" (bg), the list "Work" with one task (bw), and the task "Old" that
 * was deleted from Work before the list (bo: nested in bw, its Restore is unavailable).
 */
function setup(o: { empty?: boolean; only?: "tag" } = {}) {
  const engine = fakeEngine({
    reactive: true,
    lists: [
      list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" }),
      ...(o.empty || o.only ? [] : [list("work", { name: "Work", sortKey: "b", ...gone("bw", 2) })]),
    ],
    tasks: o.empty || o.only ? [] : [task("w1", { listId: "work", ...gone("bw", 2) }), task("old", { listId: "work", title: "Old", ...gone("bo", 3) })],
    tags: o.empty ? [] : [tag("u", { name: "urgent", ...gone("bg", 1) })],
  });
  const ctx: FakeContext = fakeContext(engine, { inboxId: () => "inbox" });
  ctx.ui.shown = "trash";
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  return { engine, ctx, commands, run };
}

// The panel's host loads the trash commands' steps with it (`app/trash-chunk.ts`): the exact `when`s, not the shell's.
beforeAll(() => loadRareSteps());

let target: HTMLElement;
beforeEach(async () => {
  await page.viewport(1280, 800);
  target = document.body.appendChild(document.createElement("div"));
  target.style.cssText = "display: flex; height: 600px";
});
afterEach(() => {
  target.remove();
  vi.restoreAllMocks();
});

async function mount(o: Parameters<typeof setup>[0] = {}, props: { hidden?: boolean } = {}) {
  const s = setup(o);
  const screen = await render(Trash, { props: { engine: s.engine, commands: s.commands, ...props }, target });
  return { ...s, screen };
}

const TAG = "Tag “urgent”";
const LIST = "List “Work” and 1 task";
const OLD = "“Old”";
const restore = (s: Awaited<ReturnType<typeof mount>>, title: string) => s.screen.getByRole("button", { name: `Restore ${title}` });
const purge = (s: Awaited<ReturnType<typeof mount>>, title: string) => s.screen.getByRole("button", { name: `Delete ${title} forever` });

describe("Trash", () => {
  it("has the heading, the More and Close buttons and the retention note", async () => {
    const s = await mount();
    await expect.element(s.screen.getByRole("complementary", { name: "Trash" })).toBeInTheDocument();
    await expect.element(s.screen.getByRole("heading", { name: "Trash" })).toBeInTheDocument();
    await expect.element(s.screen.getByRole("button", { name: "More" })).toBeInTheDocument();
    await expect.element(s.screen.getByRole("button", { name: "Close trash" })).toBeInTheDocument();
    await expect.element(s.screen.getByText("Items are deleted forever after 30 days.")).toBeInTheDocument();
  });

  it("× runs nav.trash; ⋯ opens a menu of the panel commands", async () => {
    const s = await mount();
    await userEvent.click(s.screen.getByRole("button", { name: "Close trash" }));
    expect(s.run).toHaveBeenCalledWith("nav.trash");
    expect(s.ctx.ui.shown).toBe("lists");
    s.ctx.ui.shown = "trash";
    await userEvent.click(s.screen.getByRole("button", { name: "More" }));
    await expect.element(s.screen.getByRole("menuitem", { name: "Go to backlog" })).toBeInTheDocument();
    await expect.element(s.screen.getByRole("menuitem", { name: "Close trash" })).toBeInTheDocument();
  });

  it("lists one entry per batch, newest first, with titles, meta and two named buttons each", async () => {
    const s = await mount();
    const items = s.screen.getByRole("listitem").elements();
    expect(items.map((li) => li.querySelector(".name")?.textContent)).toEqual([TAG, LIST, OLD]);
    expect(items[0]!.querySelector(".meta")?.textContent).toBe("Deleted yesterday · 29 days left");
    expect(items[1]!.querySelector(".meta")?.textContent).toBe("Deleted 2 days ago · 28 days left");
    expect(items[2]!.querySelector(".meta")?.textContent).toBe("Deleted 3 days ago · In “Work”, which is in the trash");
    for (const t of [TAG, LIST, OLD]) {
      await expect.element(restore(s, t)).toBeInTheDocument();
      await expect.element(purge(s, t)).toBeInTheDocument();
    }
  });

  it("a trashed note's entry shows the note mark in the task icon's place; restore and delete forever are as for a task (notes spec §5.2)", async () => {
    const s = await mount();
    s.engine.tasks.set("note", task("note", { listId: "inbox", title: "A thought", status: TaskStatus.NOTE, ...gone("bn", 1) }));
    s.engine.change({ task: ["note"] });
    const entry = (title: string) => target.querySelector<HTMLElement>(`[data-batch]:has([aria-label="Restore ${title}"])`)!;
    await expect.poll(() => entry("“A thought”")).not.toBeNull();
    expect(entry("“A thought”").querySelector('.kind [role="img"][aria-label="Note"]')).not.toBeNull();
    expect(entry(OLD).querySelector('[aria-label="Note"]')).toBeNull();
    expect(entry(OLD).querySelector(".kind svg")).not.toBeNull();
    await expect.element(restore(s, "“A thought”")).toBeEnabled();
    await expect.element(purge(s, "“A thought”")).toBeEnabled();
  });

  it("a trashed won't-do task's entry shows the ✕ in the task icon's place; restore and delete forever are as for a task (Won't do 2026-11-22)", async () => {
    const s = await mount();
    s.engine.tasks.set("skip", task("skip", { listId: "inbox", title: "Skipped", status: TaskStatus.WONT_DO, ...gone("bx", 1) }));
    s.engine.change({ task: ["skip"] });
    const entry = (title: string) => target.querySelector<HTMLElement>(`[data-batch]:has([aria-label="Restore ${title}"])`)!;
    await expect.poll(() => entry("“Skipped”")).not.toBeNull();
    expect(entry("“Skipped”").querySelector(`.kind [role="img"][aria-label="Won't do"]`)).not.toBeNull();
    expect(entry(OLD).querySelector(`[aria-label="Won't do"]`)).toBeNull();
    await expect.element(restore(s, "“Skipped”")).toBeEnabled();
    await expect.element(purge(s, "“Skipped”")).toBeEnabled();
  });

  it("Restore is disabled for a nested entry only; Delete forever stays enabled", async () => {
    const s = await mount();
    await expect.element(restore(s, TAG)).toBeEnabled();
    await expect.element(restore(s, LIST)).toBeEnabled();
    await expect.element(restore(s, OLD)).toBeDisabled();
    await expect.element(purge(s, OLD)).toBeEnabled();
  });

  it("a trashed goal's entry counts its check-ins and shows Feather's target; Restore brings the goal back (goals spec §4.4)", async () => {
    const s = await mount();
    s.engine.goalRows.set("run", goal("run", { title: "Run", ...gone("bgo", 1) }));
    for (const id of ["c1", "c2"]) s.engine.checkins.set(id, goalCheckin(id, "run", gone("bgo", 1)));
    s.engine.change({ goal: ["run"], goal_checkin: ["c1", "c2"] });
    const title = "Goal “Run” and 2 check-ins";
    await expect.element(restore(s, title)).toBeEnabled();
    await expect.element(purge(s, title)).toBeEnabled();
    expect(target.querySelectorAll('[data-batch="bgo"] .kind svg circle')).toHaveLength(3);
    await userEvent.click(restore(s, title));
    expect(s.run).toHaveBeenCalledWith("trash.restore", { kind: "goal", id: "run", batch: "bgo" });
    await expect.element(restore(s, title)).not.toBeInTheDocument();
    expect(s.engine.goals.get("run")?.title).toBe("Run");
  });

  it("Restore runs trash.restore on the entry's root and the entry leaves", async () => {
    const s = await mount();
    await userEvent.click(restore(s, TAG));
    expect(s.run).toHaveBeenCalledWith("trash.restore", { kind: "tag", id: "u", batch: "bg" });
    await expect.element(restore(s, TAG)).not.toBeInTheDocument();
    expect(s.engine.tags.get("u")!.deletedAt).toBeUndefined();
  });

  it("Delete forever runs trash.purge on the root (the confirm is the command's)", async () => {
    const s = await mount();
    await userEvent.click(purge(s, LIST));
    expect(s.run).toHaveBeenCalledWith("trash.purge", { kind: "list", id: "work", batch: "bw" });
    // The question is the lazy `questions` chunk's: it asks once that has loaded.
    await vi.waitFor(() => expect(s.ctx.ui.confirm).toHaveBeenCalled());
  });

  it("Empty trash runs trash.empty", async () => {
    const s = await mount();
    const empty = s.screen.getByRole("button", { name: "Empty trash" });
    await expect.element(empty).toBeEnabled();
    await userEvent.click(empty);
    expect(s.run).toHaveBeenCalledWith("trash.empty");
    expect(s.ctx.ui.confirm).toHaveBeenCalled();
  });

  it("an empty trash says so and disables Empty trash", async () => {
    const s = await mount({ empty: true });
    await expect.element(s.screen.getByRole("status")).toHaveTextContent("Trash is empty");
    await expect.element(s.screen.getByRole("button", { name: "Empty trash" })).toBeDisabled();
    expect(s.screen.getByRole("listitem").elements()).toHaveLength(0);
  });

  it("a pending entry with only its root shows no count", async () => {
    // A DELETE not yet answered holds the root alone in the batch index.
    const engine = fakeEngine({ reactive: true, lists: [list("inbox", { kind: ListKind.INBOX }), list("l", { name: "Fresh", ...gone("bp", 0) })], tasks: [task("t", { listId: "l" })] });
    const commands = createCommands(fakeContext(engine, { inboxId: () => "inbox" }), createRegistry(commandDefs));
    const screen = await render(Trash, { props: { engine, commands }, target });
    await expect.element(screen.getByRole("button", { name: "Restore List “Fresh”" })).toBeInTheDocument();
  });

  it("hidden hides the panel", async () => {
    await mount({}, { hidden: true });
    const aside = target.querySelector("aside")!;
    expect(aside.hidden).toBe(true);
    expect(getComputedStyle(aside).display).toBe("none");
  });

  describe("keys (A25)", () => {
    it("↓ / ↑ move focus to the same button of the next / previous entry; a disabled one falls back to the entry's other button", async () => {
      const s = await mount();
      restore(s, TAG).element().focus();
      await userEvent.keyboard("{ArrowDown}");
      await expect.element(restore(s, LIST)).toHaveFocus();
      // Restore of the nested entry is disabled: its Delete forever takes the focus.
      await userEvent.keyboard("{ArrowDown}");
      await expect.element(purge(s, OLD)).toHaveFocus();
      await userEvent.keyboard("{ArrowUp}");
      await expect.element(purge(s, LIST)).toHaveFocus();
      await userEvent.keyboard("{ArrowUp}");
      await expect.element(purge(s, TAG)).toHaveFocus();
      // The ends stay put.
      await userEvent.keyboard("{ArrowUp}");
      await expect.element(purge(s, TAG)).toHaveFocus();
    });

    it("shift+arrows and alt+arrows are left to the commands: no focus move, default not prevented", async () => {
      const s = await mount();
      const seen: boolean[] = [];
      const onKey = (ev: KeyboardEvent) => ev.key === "ArrowDown" && seen.push(ev.defaultPrevented);
      window.addEventListener("keydown", onKey);
      try {
        restore(s, TAG).element().focus();
        await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
        await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
        await expect.element(restore(s, TAG)).toHaveFocus();
        expect(seen).toEqual([false, false]);
        await userEvent.keyboard("{ArrowDown}");
        await expect.element(restore(s, LIST)).toHaveFocus();
      } finally {
        window.removeEventListener("keydown", onKey);
      }
    });

    it("Delete and Backspace on an entry run trash.purge and prevent the default", async () => {
      const s = await mount();
      const seen: boolean[] = [];
      const onKey = (ev: KeyboardEvent) => seen.push(ev.defaultPrevented);
      window.addEventListener("keydown", onKey);
      try {
        restore(s, LIST).element().focus();
        await userEvent.keyboard("{Delete}");
        expect(s.run).toHaveBeenLastCalledWith("trash.purge", { kind: "list", id: "work", batch: "bw" });
        purge(s, TAG).element().focus();
        await userEvent.keyboard("{Backspace}");
        expect(s.run).toHaveBeenLastCalledWith("trash.purge", { kind: "tag", id: "u", batch: "bg" });
        expect(seen).toEqual([true, true]);
      } finally {
        window.removeEventListener("keydown", onKey);
      }
    });
  });

  describe("focus survival", () => {
    it("after a restore, focus moves to the next entry's same button", async () => {
      const s = await mount();
      restore(s, TAG).element().focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(restore(s, TAG)).not.toBeInTheDocument();
      await expect.element(restore(s, LIST)).toHaveFocus();
    });

    it("after Delete forever, focus moves to the next entry's Delete forever", async () => {
      const s = await mount();
      purge(s, TAG).element().focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(purge(s, TAG)).not.toBeInTheDocument();
      await expect.element(purge(s, LIST)).toHaveFocus();
    });

    it("purging a container hides its nested entry too, and focus moves to the previous entry", async () => {
      const s = await mount();
      purge(s, LIST).element().focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(purge(s, LIST)).not.toBeInTheDocument();
      // OLD's container is gone from the store now: its entry is hidden (A20), nothing is left after the list.
      await expect.element(purge(s, OLD)).not.toBeInTheDocument();
      await expect.element(purge(s, TAG)).toHaveFocus();
    });

    it("the last entry goes: focus moves to the previous one", async () => {
      const s = await mount();
      purge(s, OLD).element().focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(purge(s, OLD)).not.toBeInTheDocument();
      await expect.element(purge(s, LIST)).toHaveFocus();
    });

    it("no entry left: focus moves to ×, as Empty trash is disabled then", async () => {
      const s = await mount({ only: "tag" });
      restore(s, TAG).element().focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(s.screen.getByRole("status")).toHaveTextContent("Trash is empty");
      await expect.element(s.screen.getByRole("button", { name: "Close trash" })).toHaveFocus();
    });

    it("Empty trash holding focus is disabled once the trash is empty: focus moves to ×", async () => {
      const s = await mount({ only: "tag" });
      const empty = s.screen.getByRole("button", { name: "Empty trash" });
      empty.element().focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(s.screen.getByRole("status")).toHaveTextContent("Trash is empty");
      await expect.element(empty).toBeDisabled();
      await expect.element(s.screen.getByRole("button", { name: "Close trash" })).toHaveFocus();
    });
  });
});
