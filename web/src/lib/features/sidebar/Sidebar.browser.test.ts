import { describe, expect, it, vi } from "vitest";
import { cdp, server, userEvent } from "vitest/browser";
import { TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { list, task } from "../../../../test/sync-fixtures";
import { draftInput, focusedKey, frame, later, many, setup, slot, target, titleOf, todo, useSidebarHooks } from "../../../../test/sidebar-harness";
import { COARSE_TREE_LEVELS } from "../../widgets/tree-indent";
import * as chunk from "./search-chunk";
import * as keysChunk from "./tree-keys-chunk";
import * as draftsChunk from "./drafts-chunk";

vi.mock("./search-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("./search-chunk")>();
  return { ...real, preloadSearch: vi.fn(real.preloadSearch), loadedSearch: vi.fn(real.loadedSearch) };
});
vi.mock("./tree-keys-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("./tree-keys-chunk")>();
  return { ...real, loadTreeKeys: vi.fn(real.loadTreeKeys), loadedTreeKeys: vi.fn(real.loadedTreeKeys) };
});
vi.mock("./drafts-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("./drafts-chunk")>();
  return { ...real, loadDrafts: vi.fn(real.loadDrafts), loadedDrafts: vi.fn(real.loadedDrafts) };
});

useSidebarHooks([chunk.preloadSearch, chunk.loadedSearch, keysChunk.loadTreeKeys, keysChunk.loadedTreeKeys, draftsChunk.loadDrafts, draftsChunk.loadedDrafts]);

describe("Sidebar", () => {
  it("carries the Sidebar covers look on its panel, Photo by default (list covers spec §4.5)", async () => {
    await setup();
    expect(target.querySelector("aside")!.dataset.sidebarCovers).toBe("photo");
  });

  it("keeps the tree's scroll offset across a search", async () => {
    const many = Array.from({ length: 300 }, (_, i) =>
      task(`t${String(i).padStart(3, "0")}`, { title: `Task ${i}`, listId: "inbox", sortKey: String(i).padStart(3, "0"), status: TaskStatus.TODO }),
    );
    const s = await setup(many);
    const el = s.scroller();
    el.scrollTop = 3400;
    el.dispatchEvent(new Event("scroll"));
    await frame();
    await userEvent.fill(s.field, "task");
    await expect.element(s.screen.getByRole("list", { name: "Search results" })).toBeInTheDocument();
    // Hidden, the scroller reads 0; WebKit reports that as a scroll (Chromium does not): do it here too.
    el.dispatchEvent(new Event("scroll"));
    await frame();
    await userEvent.keyboard("{Escape}");
    await frame();
    expect(el.hidden).toBe(false);
    expect(el.scrollTop).toBe(3400);
    // The rows in view are mounted (task 99 sits at 3400 px, 100 rows of 34: the Inbox's row is index 0).
    const row = target.querySelector<HTMLElement>('[data-key="t:t099"]');
    expect(row?.style.top).toBe("3400px");
  });

  it("⌘F moves the list to the field, and the search gives its place back", async () => {
    const s = await setup(many());
    const el = s.scroller();
    const searchAndClear = async () => {
      s.sidebar.focusSearch();
      await frame(); // the jump to the field is reported as a scroll before the first letter
      expect(el.scrollTop).toBe(0);
      await userEvent.keyboard("task");
      await expect.element(s.screen.getByRole("list", { name: "Search results" })).toBeInTheDocument();
      await userEvent.keyboard("{Escape}");
      await frame();
    };
    el.scrollTop = 3400;
    await frame();
    await searchAndClear();
    expect(el.scrollTop).toBe(3400);
    // Again with the focus still in the field: nothing is focused anew.
    await searchAndClear();
    expect(el.scrollTop).toBe(3400);
  });

  it("a scroll made after ⌘F is the place the search gives back", async () => {
    const s = await setup(many());
    const el = s.scroller();
    el.scrollTop = 3400;
    await frame();
    s.sidebar.focusSearch();
    await frame();
    el.scrollTop = 1700;
    await frame();
    await userEvent.keyboard("task");
    await expect.element(s.screen.getByRole("list", { name: "Search results" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await frame();
    expect(el.scrollTop).toBe(1700);
  });

  it("says when the results chunk failed to load and retries at the next keystroke", async () => {
    vi.mocked(chunk.loadedSearch).mockReturnValue(undefined);
    vi.mocked(chunk.preloadSearch).mockRejectedValueOnce(new Error("offline"));
    const s = await setup();
    await userEvent.fill(s.field, "a");
    await expect.element(s.screen.getByRole("status")).toHaveTextContent("Search could not load. Type to try again.");
    const calls = vi.mocked(chunk.preloadSearch).mock.calls.length;
    vi.mocked(chunk.loadedSearch).mockRestore();
    await userEvent.type(s.field, "b");
    expect(vi.mocked(chunk.preloadSearch).mock.calls.length).toBeGreaterThan(calls);
    await expect.element(s.screen.getByRole("list", { name: "Search results" })).toBeInTheDocument();
  });

  it("a task whose subtasks are all done, so none shows under it, keeps its closed subtask ring (Paper round 2, owner)", async () => {
    await setup([
      todo("p", "inbox", "a", "Parent"),
      task("c1", { title: "One", listId: "inbox", sortKey: "a", parentTaskId: "p", status: TaskStatus.DONE }),
      task("c2", { title: "Two", listId: "inbox", sortKey: "b", parentTaskId: "p", status: TaskStatus.DONE }),
      ], { hideCompletedSubtasks: true });
    expect(slot("t:c1")).toBeNull();
    expect(slot("t:p")!.querySelector('[role="img"][aria-label="2 of 2 subtasks done"]')).not.toBeNull();
  });

  it("indents a list's tasks one level: the checkbox under its list's name, the chevron under its dot (owner, 2026-11-23)", async () => {
    await setup([todo("p", "inbox", "a", "Parent"), task("c", { title: "Child", listId: "inbox", sortKey: "a", parentTaskId: "p", status: TaskStatus.TODO })]);
    const name = slot("l:inbox")!.querySelector<HTMLElement>(".name")!;
    const nameText = name.getBoundingClientRect().left + parseFloat(getComputedStyle(name).paddingLeft);
    const dot = slot("l:inbox")!.querySelector(".dot")!.getBoundingClientRect();
    const checkbox = slot("t:p")!.querySelector('input[type="checkbox"]')!.getBoundingClientRect();
    const chevron = slot("t:p")!.querySelector(".chevron")!.getBoundingClientRect();
    expect(checkbox.left).toBeCloseTo(nameText, 0);
    expect(Math.abs(chevron.left + chevron.width / 2 - (dot.left + dot.width / 2))).toBeLessThanOrEqual(2);
  });

  it("on a coarse pointer the indent stops growing past COARSE_TREE_LEVELS; a fine pointer's keeps growing (owner, 2026-11-23)", async ({ skip }) => {
    if (server.browser !== "chromium") skip(); // touch emulation (pointer: coarse) through CDP
    const lists = Array.from({ length: 10 }, (_, i) => list(`d${i + 1}`, { name: `D${i + 1}`, sortKey: "z", parentId: i === 0 ? "" : `d${i}` }));
    target.style.height = "2000px"; // every row mounted
    const { scroller } = await setup(
      lists.map((l) => todo(`t${l.id}`, l.id, "a", `Task in ${l.name}`)),
      { lists },
    );
    scroller().style.cssText += "flex: 1; height: auto"; // the harness's fixed tree height would leave rows unmounted
    await frame();
    // From the slot's left edge, at model depth i + 1: a list row's chevron, a task row's checkbox.
    const left = (key: string, sel: string) => {
      const el = slot(key)!;
      return el.querySelector(sel)!.getBoundingClientRect().left - el.getBoundingClientRect().left;
    };
    const measure = () => ({
      list: Array.from({ length: 10 }, (_, i) => left(`l:d${i + 1}`, ".chevron")),
      task: Array.from({ length: 10 }, (_, i) => left(`t:td${i + 1}`, 'input[type="checkbox"]')),
    });
    const cap = COARSE_TREE_LEVELS - 1;
    const fine = measure();
    for (const kind of ["list", "task"] as const) expect(fine[kind][9]!, `${kind}: depth 10 is deeper than depth ${COARSE_TREE_LEVELS}`).toBeGreaterThan(fine[kind][cap]!);
    try {
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      expect(matchMedia("(pointer: coarse)").matches).toBe(true);
      await frame();
      const coarse = measure();
      for (const kind of ["list", "task"] as const) {
        const [f, c] = [fine[kind], coarse[kind]];
        for (let i = 1; i <= cap; i++) expect(c[i]! - c[i - 1]!, `${kind} depth ${i + 1} grows as on a fine pointer`).toBe(f[i]! - f[i - 1]!);
        for (let i = cap + 1; i < 10; i++) expect(c[i], `${kind} depth ${i + 1} sits at depth ${COARSE_TREE_LEVELS}`).toBe(c[cap]);
      }
      expect(slot("l:d10")!.dataset.depth).toBe("10");
    } finally {
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });

  it("names each add row by its group", async () => {
    const s = await setup();
    await expect.element(s.screen.getByRole("button", { name: "Add task to Inbox" })).toBeInTheDocument();
    await expect.element(s.screen.getByRole("button", { name: "Add task to Work" })).toBeInTheDocument();
  });

  it("the Inbox's row shows the \"Inbox zero\" check in its count's place while it has no open task; other lists and the backlog never do", async () => {
    const zero = () => [...target.querySelectorAll(".count.zero")].map((el) => el.closest("[data-list-id]")?.getAttribute("data-list-id"));
    const s = await setup();
    expect(zero()).toEqual(["inbox"]); // Work is empty too, but only the Inbox celebrates
    expect(target.querySelector(".count.zero")?.getAttribute("title")).toBe("Inbox zero");
    expect(target.querySelector(".count.zero")?.textContent).toBe("Inbox zero"); // the screen reader's name
    s.engine.tasks.set("a1", todo("a1", "inbox", "a"));
    await expect.poll(zero).toEqual([]);
    await s.screen.unmount();

    await setup([later("b1", "w", "a")], { mode: "backlog" });
    expect(zero()).toEqual([]);
  });

  it("a draft opened before the drafts chunk has landed shows and takes focus once it lands (Motto 2026-11-20)", async () => {
    const real = await draftsChunk.loadDrafts();
    let land!: () => void;
    const pending = new Promise<typeof real>((resolve) => (land = () => resolve(real)));
    vi.mocked(draftsChunk.loadedDrafts).mockReturnValue(undefined);
    vi.mocked(draftsChunk.loadDrafts).mockReturnValue(pending);
    const s = await setup([]);
    s.sidebar.openTaskDraft({ by: "list", listId: "inbox" });
    await new Promise((r) => setTimeout(r, 50));
    expect(draftInput()).toBeNull();
    land();
    await expect.poll(() => document.activeElement === draftInput()).toBe(true);
    expect(draftInput()?.getAttribute("placeholder")).toBe("Add a task to Inbox");
  });

  it("a click on another group's add row while a draft holds text creates the task and opens that group's draft", async () => {
    const s = await setup([task("a1", { title: "First", listId: "inbox", sortKey: "a", status: TaskStatus.TODO })]);
    s.sidebar.openTaskDraft({ by: "list", listId: "inbox" });
    await expect.poll(() => document.activeElement === draftInput()).toBe(true);
    await userEvent.type(draftInput()!, "Second");
    await userEvent.click(s.screen.getByRole("button", { name: "Add task to Work" }));
    await expect.poll(() => draftInput()?.getAttribute("placeholder")).toBe("Add a task to Work");
    expect(document.activeElement).toBe(draftInput());
    expect([...s.engine.tasks.values()].map((t) => `${t.listId}:${t.title}`).sort()).toEqual(["inbox:First", "inbox:Second"]);
  });

  describe("tree keys (M4c)", () => {
    const three = () => [todo("a1", "inbox", "a"), todo("w1", "w", "a"), todo("w2", "w", "b")];

    /** Holds the tree-keys chunk pending until `release()`; the real module is already loaded. */
    function holdKeys() {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      vi.mocked(keysChunk.loadedTreeKeys).mockReturnValue(undefined);
      vi.mocked(keysChunk.loadTreeKeys).mockImplementation(async () => {
        await gate;
        vi.mocked(keysChunk.loadedTreeKeys).mockRestore();
        return import("./tree-keys");
      });
      return release;
    }

    it("a tree key before the chunk has landed is taken, and applied to the same row once it lands (↓, Home, End)", async () => {
      await setup(three());
      const release = holdKeys();
      const downs: boolean[] = [];
      target.addEventListener("keydown", (ev) => downs.push(ev.defaultPrevented));
      titleOf("t:a1").focus();
      await userEvent.keyboard("{ArrowDown}");
      expect(downs).toEqual([true]);
      expect(focusedKey()).toBe("t:a1");
      release();
      await vi.waitFor(() => expect(focusedKey()).toBe("a:inbox"));
      await userEvent.keyboard("{Home}");
      expect(focusedKey()).toBe("l:inbox");
      await userEvent.keyboard("{End}");
      expect(focusedKey()).toBe("new-list");
    });

    it("tree keys pressed before the chunk lands queue in order: ↓↓ moves twice, ↓ then End goes to the last row", async () => {
      await setup(three());
      const release = holdKeys();
      titleOf("t:a1").focus();
      await userEvent.keyboard("{ArrowDown}{ArrowDown}");
      expect(focusedKey()).toBe("t:a1");
      release();
      await vi.waitFor(() => expect(focusedKey()).toBe("l:w"));
      // Pending again (a fresh hold): ↓ then End.
      const release2 = holdKeys();
      await userEvent.keyboard("{ArrowDown}{End}");
      release2();
      await vi.waitFor(() => expect(focusedKey()).toBe("new-list"));
    });

    it("queued keys are dropped when focus has left their row meanwhile", async () => {
      await setup(three());
      const release = holdKeys();
      titleOf("t:a1").focus();
      await userEvent.keyboard("{ArrowDown}{ArrowDown}");
      titleOf("t:w2").focus();
      release();
      await frame();
      expect(focusedKey()).toBe("t:w2");
    });

    it("a failed tree-keys load drops the key; the next key asks the loader again and lands", async () => {
      await setup(three());
      vi.mocked(keysChunk.loadedTreeKeys).mockReturnValue(undefined);
      vi.mocked(keysChunk.loadTreeKeys).mockRejectedValueOnce(new Error("offline"));
      titleOf("t:a1").focus();
      await userEvent.keyboard("{ArrowDown}");
      await frame();
      expect(focusedKey()).toBe("t:a1");
      const calls = vi.mocked(keysChunk.loadTreeKeys).mock.calls.length;
      vi.mocked(keysChunk.loadTreeKeys).mockImplementation(async () => {
        vi.mocked(keysChunk.loadedTreeKeys).mockRestore();
        return import("./tree-keys");
      });
      await userEvent.keyboard("{ArrowDown}");
      expect(vi.mocked(keysChunk.loadTreeKeys).mock.calls.length).toBeGreaterThan(calls);
      await vi.waitFor(() => expect(focusedKey()).toBe("a:inbox"));
    });

    it("↓ / ↑ move focus over the rows; Home / End to the first / last", async () => {
      await setup(three());
      titleOf("t:a1").focus();
      await userEvent.keyboard("{ArrowDown}");
      expect(focusedKey()).toBe("a:inbox");
      await userEvent.keyboard("{ArrowDown}");
      expect(focusedKey()).toBe("l:w");
      await userEvent.keyboard("{ArrowUp}{ArrowUp}");
      expect(focusedKey()).toBe("t:a1");
      await userEvent.keyboard("{End}");
      expect(focusedKey()).toBe("new-list");
      await userEvent.keyboard("{Home}");
      expect(focusedKey()).toBe("l:inbox");
    });

    it("← on an expanded list collapses it through the command; ← on a task goes to its list; → to the first child", async () => {
      const s = await setup(three());
      titleOf("t:w2").focus();
      await userEvent.keyboard("{ArrowLeft}");
      expect(focusedKey()).toBe("l:w");
      await userEvent.keyboard("{ArrowRight}");
      expect(focusedKey()).toBe("t:w1");
      await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
      expect(s.run).toHaveBeenCalledWith("sidebar.toggleCollapsed", { key: "w" });
    });

    it("→ on a closed Completed opens it through sidebar.toggleDone", async () => {
      const s = await setup([...three(), task("d1", { title: "Old", listId: "w", sortKey: "c", status: TaskStatus.DONE })], { showCompleted: true });
      slot("d:w")!.querySelector("button")!.focus();
      await userEvent.keyboard("{ArrowRight}");
      expect(s.run).toHaveBeenCalledWith("sidebar.toggleDone", { listId: "w" });
    });

    it("handled keys never reach the window, even on a leaf with nothing to do", async () => {
      await setup(three());
      const seen: KeyboardEvent[] = [];
      const listen = (e: KeyboardEvent) => seen.push(e);
      window.addEventListener("keydown", listen);
      try {
        titleOf("t:w2").focus();
        await userEvent.keyboard("{ArrowRight}");
        await userEvent.keyboard("{ArrowLeft}");
        expect(seen.map((e) => [e.key, e.defaultPrevented])).toEqual([
          ["ArrowRight", true],
          ["ArrowLeft", true],
        ]);
      } finally {
        window.removeEventListener("keydown", listen);
      }
    });

    it("leaves a rename input, a draft, an open menu and modified keys alone", async () => {
      const s = await setup(three());
      const seen: KeyboardEvent[] = [];
      const listen = (e: KeyboardEvent) => seen.push(e);
      window.addEventListener("keydown", listen);
      try {
        // A modifier: alt+↑ is Move up (the window's), not a tree key.
        titleOf("t:w2").focus();
        await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
        expect(focusedKey()).toBe("t:w2");
        expect(seen.at(-1)?.defaultPrevented).toBe(false);
        // An open menu (Shift+F10) keeps its arrows.
        await userEvent.keyboard("{Shift>}{F10}{/Shift}");
        await expect.element(s.screen.getByRole("menu")).toBeInTheDocument();
        s.run.mockClear();
        await userEvent.keyboard("{ArrowLeft}");
        expect(document.activeElement?.closest('[role="menu"]')).not.toBeNull();
        expect(s.run).not.toHaveBeenCalledWith("sidebar.toggleCollapsed", expect.anything());
        await userEvent.keyboard("{Escape}");
        // A draft's input.
        s.sidebar.openTaskDraft({ by: "list", listId: "w" });
        await expect.poll(() => document.activeElement === draftInput()).toBe(true);
        await userEvent.keyboard("{ArrowLeft}{ArrowUp}");
        expect(document.activeElement).toBe(draftInput());
        expect(seen.at(-1)?.defaultPrevented).toBe(false);
        // A rename input.
        await userEvent.keyboard("{Escape}");
        await userEvent.click(s.screen.getByRole("button", { name: "Work", exact: true }), { button: "right" });
        await userEvent.click(s.screen.getByRole("menuitem", { name: "Rename" }));
        await expect.poll(() => target.querySelector('[data-key="l:w"] input')).not.toBeNull();
        const input = target.querySelector<HTMLInputElement>('[data-key="l:w"] input');
        expect(input).not.toBeNull();
        s.run.mockClear();
        await userEvent.keyboard("{ArrowLeft}");
        expect(document.activeElement).toBe(input);
        expect(s.run).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener("keydown", listen);
      }
    });
  });

  describe("backlog mode (M5a)", () => {
    const pointer = (type: string, x: number, y: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 1,
        isPrimary: true,
        pointerType: "mouse",
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: x,
        clientY: y,
      });

    it("shows the Backlog heading, its × running nav.backlog and the ⋯ menu with Go to trash", async () => {
      const s = await setup([later("b1", "w", "a")], { mode: "backlog" });
      await expect.element(s.screen.getByRole("heading", { name: "Backlog" })).toBeInTheDocument();
      await expect.element(s.screen.getByRole("complementary", { name: "Backlog" })).toBeInTheDocument();
      await userEvent.click(s.screen.getByRole("button", { name: "Close backlog" }));
      expect(s.run).toHaveBeenCalledWith("nav.backlog");
      await userEvent.click(s.screen.getByRole("button", { name: "More", exact: true }));
      await expect.element(s.screen.getByRole("menuitem", { name: "Go to trash" })).toBeInTheDocument();
      s.run.mockClear();
      await userEvent.click(s.screen.getByRole("menuitem", { name: "Go to trash" }));
      expect(s.run.mock.calls.map((c) => c[0])).toEqual(["nav.trash"]);
    });

    /**
     * The header inside the 320 px panel: the buttons end at the side gutter, the title and the
     * buttons share the first row, and the switch overlaps neither (it wraps below when it does not
     * fit). Returns whether the switch wrapped.
     */
    /** The header is one row: the title, then the tools at the end, centred on each other, inside the panel; no switch. */
    function headerLayout(): void {
      const head = target.querySelector<HTMLElement>(".head")!;
      const h = head.getBoundingClientRect();
      const gutter = parseFloat(getComputedStyle(head).paddingLeft);
      const tools = head.querySelector(".tools")!.getBoundingClientRect();
      const title = head.querySelector("h2")!.getBoundingClientRect();
      expect(head.querySelector('[role="radiogroup"]')).toBeNull();
      expect(target.querySelector("aside")!.getBoundingClientRect().width).toBe(320);
      expect(tools.right).toBeLessThanOrEqual(h.right - gutter + 0.5);
      expect(title.right).toBeLessThanOrEqual(tools.left);
      expect(Math.abs(title.top + title.height / 2 - (tools.top + tools.height / 2))).toBeLessThanOrEqual(1);
    }

    it("the header is one row in both panels: the title and the tools, no grouping switch (it is in ⋯)", async () => {
      const s = await setup([later("b1", "w", "a")]);
      headerLayout();
      await s.screen.rerender({ mode: "backlog" });
      headerLayout();
    });

    it("the header fits the panel with 44 px buttons (a coarse pointer)", async () => {
      // The coarse pointer's sizes, forced (the harness cannot emulate `pointer: coarse`).
      const style = document.head.appendChild(document.createElement("style"));
      style.textContent = ".sidebar .head { --btn: 2.75rem !important } .sidebar .head .icon-btn { width: 2.75rem !important; height: 2.75rem !important }";
      try {
        const s = await setup([later("b1", "w", "a")]);
        expect(target.querySelector<HTMLElement>(".head .icon-btn")!.getBoundingClientRect().width).toBe(44);
        headerLayout();
        await s.screen.rerender({ mode: "backlog" });
        headerLayout();
      } finally {
        style.remove();
      }
    });

    it("the ⋯ menu offers a grouping not shown and runs sidebar.groupBy with it", async () => {
      const s = await setup();
      await expect.element(s.screen.getByRole("heading", { name: "Lists" })).toBeInTheDocument();
      await userEvent.click(s.screen.getByRole("button", { name: "More", exact: true }));
      await userEvent.click(s.screen.getByRole("menuitem", { name: "Group by priority" }));
      expect(s.run).toHaveBeenCalledWith("sidebar.groupBy", { by: "priority" });
    });

    it("the lists header has the ⋯ menu (Go to backlog, Go to trash) and no ×", async () => {
      const s = await setup();
      await expect.element(s.screen.getByRole("heading", { name: "Lists" })).toBeInTheDocument();
      expect(target.querySelector('[aria-label="Close backlog"]')).toBeNull();
      await userEvent.click(s.screen.getByRole("button", { name: "More", exact: true }));
      await expect.element(s.screen.getByRole("menuitem", { name: "Go to backlog" })).toBeInTheDocument();
      await expect.element(s.screen.getByRole("menuitem", { name: "Go to trash" })).toBeInTheDocument();
    });

    it("says the backlog is empty, with a hint", async () => {
      const s = await setup([todo("a1", "inbox", "a")], { mode: "backlog" });
      await expect.element(s.screen.getByRole("status")).toHaveTextContent("The backlog is empty");
      await expect.element(s.screen.getByText("Press B on a task to move it here.")).toBeInTheDocument();
      expect(slot("t:a1")).toBeNull();
    });

    it("shows a backlog task under its list with its subtasks; a list without backlog tasks is absent", async () => {
      await setup([todo("a1", "inbox", "a"), later("b1", "w", "a"), later("b2", "w", "a", "b1"), todo("w1", "w", "b")], { mode: "backlog" });
      expect([...target.querySelectorAll<HTMLElement>(".slot")].map((el) => el.dataset.key)).toEqual(["l:w", "t:b1", "t:b2", "a:w"]);
    });

    it("names its add rows for the backlog; their draft creates a backlog task", async () => {
      const s = await setup([later("b1", "w", "a")], { mode: "backlog" });
      await userEvent.click(s.screen.getByRole("button", { name: "Add backlog task to Work" }));
      await expect.poll(() => document.activeElement === draftInput()).toBe(true);
      expect(draftInput()!.placeholder).toBe("Add a backlog task to Work");
      await userEvent.type(draftInput()!, "Later{Enter}");
      expect(s.run).toHaveBeenCalledWith("task.create", { title: "Later", group: { by: "list", listId: "w" }, backlog: true });
      const created = [...s.engine.tasks.values()].find((t) => t.title === "Later");
      expect(created?.status).toBe(TaskStatus.BACKLOG);
    });

    it("a drag over the panel shows no drop line and drops nothing", async () => {
      const s = await setup([later("b1", "w", "a"), later("b2", "w", "b"), later("b3", "w", "c")], { mode: "backlog" });
      const from = titleOf("t:b1").getBoundingClientRect();
      const to = slot("t:b3")!.getBoundingClientRect();
      titleOf("t:b1").dispatchEvent(pointer("pointerdown", from.left + 10, from.top + 5));
      for (let y = from.top + 5; y <= to.bottom - 2; y += 8) {
        window.dispatchEvent(pointer("pointermove", from.left + 10, y));
        await frame();
      }
      const list = s.scroller();
      expect(list.classList.contains("dragging")).toBe(true);
      expect(list.dataset.drop).toBe("none");
      expect(target.querySelector(".line, .inside")).toBeNull();
      s.run.mockClear();
      window.dispatchEvent(pointer("pointerup", from.left + 10, to.bottom - 2));
      await frame();
      expect(s.run).not.toHaveBeenCalled();
    });

    it("focusHeader focuses the × in the backlog, the ⋯ in the lists", async () => {
      const s = await setup([later("b1", "w", "a")], { mode: "backlog" });
      s.sidebar.focusHeader();
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Close backlog");
      await s.screen.rerender({ mode: "lists" });
      s.sidebar.focusHeader();
      expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
    });

    it("leaveSearch clears a query", async () => {
      const s = await setup([later("b1", "w", "a")], { mode: "backlog" });
      await userEvent.fill(s.field, "b1");
      const gone = () => s.scroller().closest("[hidden]") !== null;
      expect(gone()).toBe(true);
      s.sidebar.leaveSearch();
      expect(gone()).toBe(false);
      await expect.element(s.field).toHaveValue("");
    });

    it("j walks the backlog rows", async () => {
      const s = await setup([todo("a1", "inbox", "a"), later("b1", "w", "a"), later("b2", "w", "a", "b1"), later("b3", "w", "b")], { mode: "backlog" });
      expect(s.sidebar.stepSelection(1)).toEqual({ id: "b1", surface: "sidebar", key: "t:b1" });
      await s.screen.rerender({ selectedId: "b1", selectedKey: "t:b1" });
      expect(s.sidebar.stepSelection(1)).toEqual({ id: "b2", surface: "sidebar", key: "t:b2" });
      await s.screen.rerender({ selectedId: "b2", selectedKey: "t:b2" });
      expect(s.sidebar.stepSelection(1)).toEqual({ id: "b3", surface: "sidebar", key: "t:b3" });
    });

    it("a task marked won't do in this tab lingers in place with its ✕, as a completed one does, then leaves the open rows (Won't do 2026-11-22, spec §5.4)", async () => {
      const s = await setup([todo("a1", "inbox", "a"), todo("a2", "inbox", "b")]);
      expect(s.commands.run("task.toggleWontDo", { id: "a1" })).toBe("ran");
      // Still in place, checked with the ✕, and no moment plays.
      await expect.poll(() => slot("t:a1")?.querySelector<HTMLInputElement>('input[data-mark="cross"]')?.checked).toBe(true);
      expect(slot("t:a1")!.querySelector("label.completing")).toBeNull();
      // Then it moves to "Completed" (collapsed here): gone from the open rows.
      await expect.poll(() => slot("t:a1"), { timeout: 2000 }).toBeNull();
      expect(slot("t:a2")).not.toBeNull();
    });

    it("a task completed in the lists does not linger as a root of the backlog after a switch (C3)", async () => {
      const s = await setup([todo("a1", "inbox", "a"), later("b1", "w", "a")]);
      await userEvent.click(s.screen.getByRole("checkbox", { name: "Complete a1" }));
      // Lingering in the lists: still in place.
      expect(slot("t:a1")).not.toBeNull();
      await s.screen.rerender({ mode: "backlog" });
      expect(slot("t:a1")).toBeNull();
      expect(slot("t:b1")).not.toBeNull();
    });
  });
});
