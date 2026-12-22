import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { AttachmentKind, CoverSource, Op, ScheduleKind, TaskStatus, UploadState, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, deviceZone, parseIsoDate } from "../core/time";
import { COMPLETE_MS, celebrate } from "../ui";
import { loadConvert, type EditorMode } from "../commands";
import { attachment, cover, covered, mut, reminders, repeating, task } from "../../../test/sync-fixtures";
import { fakePort } from "../../../test/attachments-port";
import { calls, description, heading, loadCoverPicker, setup, type Setup } from "../../../test/task-editor-harness";

// The picker inside the editor talks to a fake proxy: no test reaches the network.
vi.mock("../sync/photos", () => ({
  createPhotosClient: () => ({
    search: () => Promise.resolve({ ok: true, value: { totalPages: 1, photos: [{ id: "p1", raw: "/fixtures/p1.jpg?ixid=1", color: "#224466", width: 300, height: 200, alt: "Sea", authorName: "Grace Hopper", authorUsername: "grace", downloadLocation: "https://api.unsplash.com/photos/p1/download?ixid=1" }] } }),
    use: () => Promise.resolve({ ok: true, value: undefined }),
  }),
}));

describe("TaskEditor reminders (M5c)", () => {
  const dated = (over: Partial<Task> = {}) =>
    task("t1", { title: "Buy a gift", listId: "l1", status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16", ...over });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: atWallTime(parseIsoDate("2026-11-16"), 14 * 60, deviceZone()).epochMilliseconds, shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("the schedule chip shows a bell and says how many reminders the task has", async () => {
    const s = await setup({ tasks: [dated({ reminders: reminders("d1m540", "d0m540") })] });
    const chip = s.screen.getByRole("button", { name: "Schedule: Today, 2 reminders" });
    await expect.element(chip).toBeVisible();
    expect(chip.element().innerHTML).toContain("M13.73 21");
    await s.screen.unmount();
    const one = await setup({ tasks: [dated({ reminders: reminders("d0m540") })] });
    await expect.element(one.screen.getByRole("button", { name: "Schedule: Today, 1 reminder" })).toBeVisible();
  });

  it("reminders set from an upcoming occurrence's editor change the series and detach nothing (A26)", async () => {
    const s = await setup({ tasks: [repeating("t1", "FREQ=DAILY", "2026-11-16", { title: "Buy a gift", listId: "l1" })], occurrence: "2026-11-18" });
    await expect.element(s.screen.getByText(/Occurrence on/)).toBeVisible();
    await userEvent.click(s.screen.getByRole("button", { name: /^Schedule: / }));
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "The day before · 09:00" }));
    const sent = s.run.mock.calls.filter((c) => c[0] === "task.setReminders");
    expect(sent).toHaveLength(1);
    expect(sent[0]![1]).not.toHaveProperty("occurrence");
    expect(s.engine.tasks.size).toBe(1);
    const t = s.engine.tasks.get("t1")!;
    expect(t.reminders).toHaveLength(1);
    expect(t.rrule).toBe("FREQ=DAILY");
    expect(t.exdates).toEqual([]);
  });

  it("a task without reminders has neither", async () => {
    const s = await setup({ tasks: [dated()] });
    const chip = s.screen.getByRole("button", { name: "Schedule: Today", exact: true });
    await expect.element(chip).toBeVisible();
    expect(chip.element().innerHTML).not.toContain("M13.73 21");
  });
});

describe("TaskEditor repeat (M5b)", () => {
  const ZONE = deviceZone();
  const series = (over: Partial<Task> = {}) => repeating("t1", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { title: "Buy a gift", listId: "l1", ...over });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: atWallTime(parseIsoDate("2026-11-16"), 14 * 60, ZONE).epochMilliseconds, shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("the schedule chip shows the repeat label and says it repeats", async () => {
    const s = await setup({ tasks: [series()] });
    const chip = s.screen.getByRole("button", { name: "Schedule: Today, repeats weekly" });
    await expect.element(chip).toHaveTextContent("Today · Weekly");
    expect(chip.element().querySelector("svg + span.repeat svg, span.repeat svg")).not.toBeNull();
  });

  it("the series' menu (no occurrence) offers Skip this occurrence, not Edit separately", async () => {
    const s = await setup({ tasks: [series()] });
    await userEvent.click(s.screen.getByRole("button", { name: "More actions" }));
    await expect.element(s.screen.getByRole("menuitem", { name: "Skip this occurrence" })).toBeVisible();
    expect(s.screen.getByRole("menuitem", { name: "Edit this occurrence separately" }).query()).toBeNull();
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Skip this occurrence" }));
    expect(s.run).toHaveBeenCalledWith("task.skipOccurrence", { id: "t1" });
  });

  it("a done task that kept its rule is no series: the chip shows no repeat (A11)", async () => {
    const s = await setup({ tasks: [series({ status: TaskStatus.DONE })] });
    const chip = s.screen.getByRole("button", { name: "Schedule: Today", exact: true });
    await expect.element(chip).toHaveTextContent("Today");
    expect(chip.element().querySelector(".repeat")).toBeNull();
  });

  it("a timed occurrence's line names its date on the device's clock (a 09:00 Tokyo series seen from New York)", async () => {
    const resolved = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "America/New_York" } as Intl.ResolvedDateTimeFormatOptions);
    try {
      const startAt = atWallTime(parseIsoDate("2026-11-17"), 9 * 60, "Asia/Tokyo");
      const t = repeating("t1", "FREQ=WEEKLY;BYDAY=TU", { kind: "timed", startAt, endAt: startAt.add({ hours: 1 }), tz: "Asia/Tokyo" }, { title: "Call", listId: "l1" });
      const s = await setup({ tasks: [t], occurrence: "2026-11-24" });
      await expect.element(s.screen.getByText("Occurrence on Mon 23 Nov")).toBeVisible();
      await expect.element(s.screen.getByRole("checkbox", { name: "Complete Call on Mon 23 Nov" })).toBeInTheDocument();
    } finally {
      resolved.mockRestore();
    }
  });

  it("an upcoming occurrence shows its line, its checkbox completes it, and the menu skips or detaches it", async () => {
    const s = await setup({ tasks: [series()], occurrence: "2026-11-23" });
    await expect.element(s.screen.getByText("Occurrence on Mon 23 Nov")).toBeVisible();
    await userEvent.click(s.screen.getByRole("button", { name: "More actions" }));
    await expect.element(s.screen.getByRole("menuitem", { name: "Skip this occurrence" })).toBeVisible();
    await expect.element(s.screen.getByRole("menuitem", { name: "Edit this occurrence separately" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(s.screen.getByRole("checkbox", { name: "Complete Buy a gift on Mon 23 Nov" }));
    expect(s.run).toHaveBeenCalledWith("task.toggleDone", { id: "t1", occurrence: "2026-11-23" });
  });

  it("completing the series from the editor's box plays the moment on the box, which stays unchecked", async () => {
    const s = await setup({ tasks: [series()] });
    s.ctx.ui.completed.mockImplementation(({ ids }) => celebrate(ids));
    const input = s.screen.getByRole("checkbox", { name: "Complete Buy a gift" }).element() as HTMLInputElement;
    const box = input.closest<HTMLElement>("label.box")!;
    input.click();
    await expect.poll(() => box.classList.contains("completing")).toBe(true);
    expect(box.classList.contains("flash")).toBe(true);
    expect(input.checked).toBe(false);
    await expect.poll(() => box.classList.contains("completing"), { timeout: COMPLETE_MS + 1000 }).toBe(false);
    expect(input.checked).toBe(false);
  });

  it("the current occurrence, a stale one and a plain task show no occurrence line and complete the series", async () => {
    for (const occurrence of ["2026-11-16", "2026-11-24", undefined]) {
      const s = await setup({ tasks: [series()], occurrence });
      expect(s.screen.container.querySelector(".occurrence")).toBeNull();
      await userEvent.click(s.screen.getByRole("checkbox", { name: "Complete Buy a gift" }));
      expect(s.run).toHaveBeenCalledWith("task.toggleDone", { id: "t1" });
      await s.screen.unmount();
    }
  });
});

describe("TaskEditor cover strip (task cover spec §4, §5.3, A16, A17)", () => {
  const strip = (s: Setup) => s.screen.container.querySelector<HTMLElement>(".strip");
  const photo = (s: Setup) => s.screen.container.querySelector<HTMLElement>('[role="img"]')!;
  const coverCalls = (s: Setup) => calls(s, "task.setCover");

  it("an inherited cover (list covers spec §4.3): the strip, the credit and Change, no Reposition, no Use list cover", async () => {
    const s = await setup({ tasks: [task("t1", { title: "Swim", listId: "l1" })], listCover: cover() });
    await expect.element(s.screen.getByRole("img", { name: "Cover photo by Ada Lovelace" })).toBeInTheDocument();
    await expect.element(s.screen.getByRole("link", { name: "Ada Lovelace" })).toBeInTheDocument();
    await expect.element(s.screen.getByRole("button", { name: "Change" })).toBeInTheDocument();
    expect(s.screen.getByRole("button", { name: "Reposition" }).query()).toBeNull();
    expect(s.screen.getByRole("button", { name: "Use list cover" }).query()).toBeNull();
  });

  it("an own cover under a list with a cover: Reposition and a Use list cover chip; running it shows the inherited state", async () => {
    const s = await setup({ tasks: [covered("t1", { title: "Swim", listId: "l1" }, { photoId: "mine" })], listCover: cover({ photoId: "theirs", authorName: "Grace Hopper", authorUsername: "grace" }) });
    await expect.element(s.screen.getByRole("img", { name: "Cover photo by Ada Lovelace" })).toBeInTheDocument();
    await expect.element(s.screen.getByRole("button", { name: "Reposition" })).toBeInTheDocument();
    await userEvent.click(s.screen.getByRole("button", { name: "Use list cover" }));
    expect(s.run).toHaveBeenCalledWith("task.useListCover", { id: "t1" });
    expect(s.engine.tasks.get("t1")!.cover).toBeUndefined();
    await expect.element(s.screen.getByRole("img", { name: "Cover photo by Grace Hopper" })).toBeInTheDocument();
    await expect.poll(() => s.screen.getByRole("button", { name: "Reposition" }).query()).toBeNull();
    await expect.poll(() => s.screen.getByRole("button", { name: "Use list cover" }).query()).toBeNull();
    await expect.element(s.screen.getByRole("button", { name: "Change" })).toBeInTheDocument();
  });

  it("an own cover under a list without one offers no Use list cover", async () => {
    const s = await setup({ tasks: [covered("t1", { title: "Swim", listId: "l1" })] });
    await expect.element(s.screen.getByRole("button", { name: "Reposition" })).toBeInTheDocument();
    expect(s.screen.getByRole("button", { name: "Use list cover" }).query()).toBeNull();
  });

  it("a NONE cover under a list with a cover shows no strip, where an inheriting task of that list does", async () => {
    const listCover = cover();
    const inherits = await setup({ tasks: [task("t1", { title: "Swim", listId: "l1" })], listCover });
    await expect.element(inherits.screen.getByRole("img", { name: "Cover photo by Ada Lovelace" })).toBeInTheDocument();
    inherits.screen.unmount();
    const none = await setup({ tasks: [task("t1", { title: "Swim", listId: "l1", cover: cover({ source: CoverSource.NONE }) })], listCover });
    await expect.element(none.screen.getByRole("textbox", { name: "Task title" })).toBeInTheDocument();
    expect(none.screen.container.querySelector(".strip")).toBeNull();
  });

  // Owner 2026-12-22: ⋯ loads the cover's chunk, whose unseen mark pushed the bar down.
  it("opening ⋯ moves nothing in a box without a cover", async () => {
    const s = await setup({ tasks: [task("t1", { title: "Swim", listId: "l1" })] });
    const bar = s.screen.container.querySelector(".bar")!;
    const at = () => bar.getBoundingClientRect().top - bar.parentElement!.getBoundingClientRect().top;
    const before = at();
    await userEvent.click(s.screen.getByRole("button", { name: "More actions" }));
    await expect.poll(() => bar.previousElementSibling).not.toBeNull(); // the chunk has loaded
    expect(at()).toBe(before);
  });

  it("shows no strip and no placeholder without a cover", async () => {
    const s = await setup();
    expect(strip(s)).toBeNull();
    expect(s.screen.container.querySelector('[role="img"]')).toBeNull();
    expect(s.screen.container.querySelector(".editor.covered")).toBeNull();
  });

  it("shows the strip at the top, 120 px compact and 200 px full, a named image with the 1080 px rendition", async () => {
    for (const [mode, height] of [["compact", 120], ["full", 200]] as const) {
      const s = await setup({ tasks: [covered("t1", { title: "Swim" }, { focusX: 30, focusY: 70 })], mode });
      await expect.element(s.screen.getByRole("img", { name: "Cover photo by Ada Lovelace" })).toBeInTheDocument();
      expect(strip(s)!.getBoundingClientRect().height).toBe(height);
      // At the very top, edge to edge: nothing of the editor above it.
      const editor = s.screen.container.querySelector<HTMLElement>(".editor")!;
      expect(editor.firstElementChild).toBe(strip(s));
      expect(photo(s).style.getPropertyValue("--cover-img")).toBe('url("/fixtures/cover.jpg?ixid=fixture&w=1080&q=60&auto=format")');
      expect(getComputedStyle(photo(s)).backgroundPosition).toContain("30% 70%");
      // The bar (checkbox, schedule, flag) comes under the strip; nothing floats over the photo but its controls.
      const bar = s.screen.container.querySelector(".bar")!;
      expect(bar.getBoundingClientRect().top).toBeGreaterThanOrEqual(strip(s)!.getBoundingClientRect().bottom);
      // The lazy controls are laid exactly over the strip.
      await expect.poll(() => s.screen.container.querySelector(".controls")).not.toBeNull();
      const box = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
      expect(box(s.screen.container.querySelector(".controls")!)).toEqual(box(strip(s)!));
      await s.screen.unmount();
    }
  });

  it("a theme's --cover-mount: 1 mounts the strip inside the padding, small corners all round, the controls on it (Paper round 2)", async () => {
    const root = document.documentElement;
    root.style.setProperty("--cover-mount", "1");
    root.style.setProperty("--radius-sm", "0.25rem");
    try {
      const box = (el: Element) => {
        const r = el.getBoundingClientRect();
        return [r.left, r.top, r.width, r.height];
      };
      for (const [mode, inset] of [["compact", 16], ["full", 0]] as const) {
        const s = await setup({ tasks: [covered("t1", { title: "Swim" })], mode });
        await expect.element(s.screen.getByRole("img", { name: "Cover photo by Ada Lovelace" })).toBeInTheDocument();
        const editor = s.screen.container.querySelector<HTMLElement>(".editor")!.getBoundingClientRect();
        const r = strip(s)!.getBoundingClientRect();
        // Compact: the editor's 16 px padding all round (edge to edge it is -16); full: the dialog body's padding, so
        // flush with the editor's own box (edge to edge it is -20).
        expect([r.left - editor.left, r.top - editor.top, editor.right - r.right]).toEqual([inset, inset, inset]);
        const cs = getComputedStyle(strip(s)!);
        expect([cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius]).toEqual(["4px", "4px", "4px", "4px"]);
        await expect.poll(() => s.screen.container.querySelector(".controls")).not.toBeNull();
        expect(box(s.screen.container.querySelector(".controls")!)).toEqual(box(strip(s)!));
        await s.screen.unmount();
      }
    } finally {
      root.style.removeProperty("--cover-mount");
      root.style.removeProperty("--radius-sm");
    }
  });

  it("an upload's strip is named Cover photo", async () => {
    const s = await setup({ tasks: [covered("t1", {}, { authorName: "", authorUsername: "", photoId: "" })] });
    await expect.element(s.screen.getByRole("img", { name: "Cover photo" })).toBeInTheDocument();
  });

  it("loads the controls: the credit with UTM links; Change and Reposition show on focus-within", async () => {
    const load = vi.fn(loadCoverPicker);
    const s = await setup({ tasks: [covered("t1")], loadCoverPicker: load });
    const profile = s.screen.getByRole("link", { name: "Ada Lovelace" });
    await expect.element(profile).toHaveAttribute("href", "https://unsplash.com/@ada?utm_source=todopia&utm_medium=referral");
    await expect.element(s.screen.getByRole("link", { name: "Unsplash" })).toHaveAttribute("href", "https://unsplash.com/?utm_source=todopia&utm_medium=referral");
    expect(load).toHaveBeenCalled();
    const change = s.screen.getByRole("button", { name: "Change" }).element();
    const acts = change.parentElement!;
    await userEvent.hover(s.screen.getByRole("textbox", { name: "Task title" })); // the pointer off the strip
    await expect.poll(() => getComputedStyle(acts).opacity).toBe("0");
    await userEvent.hover(s.screen.container.querySelector<HTMLElement>(".controls")!); // laid over the strip
    await expect.poll(() => getComputedStyle(acts).opacity).toBe("1");
    await userEvent.hover(s.screen.getByRole("textbox", { name: "Task title" }));
    await expect.poll(() => getComputedStyle(acts).opacity).toBe("0");
    change.focus();
    await expect.poll(() => getComputedStyle(acts).opacity).toBe("1");
    await userEvent.click(change);
    expect(s.run).toHaveBeenCalledWith("task.pickCover", { id: "t1" });
  });

  /** The pending point Reposition shows on the strip (empty when none: the stored point shows). */
  const pending = (s: Setup) => [photo(s).style.getPropertyValue("--cover-px"), photo(s).style.getPropertyValue("--cover-py")];

  it("Reposition by keys: 5 %, shift 1 %, the strip moves alone; Enter commits once with the session", async () => {
    const s = await setup({ tasks: [covered("t1")] });
    await userEvent.click(s.screen.getByRole("button", { name: "Reposition" }));
    const surface = s.screen.getByRole("button", { name: /^Reposition the cover/ });
    await expect.element(surface).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}{Shift>}{ArrowDown}{/Shift}");
    expect(pending(s)).toEqual(["55%", "51%"]);
    expect(getComputedStyle(photo(s)).backgroundPosition).toContain("55% 51%");
    expect(coverCalls(s)).toHaveLength(0);
    expect(s.engine.tasks.get("t1")!.cover!.focusX).toBe(50);
    await userEvent.keyboard("{Enter}");
    expect(coverCalls(s)).toHaveLength(1);
    expect(coverCalls(s)[0]![1]).toMatchObject({ id: "t1", session: s.session, cover: { focusX: 55, focusY: 51, photoId: "fixture" } });
    expect(s.engine.tasks.get("t1")!.cover).toMatchObject({ focusX: 55, focusY: 51 });
    expect(pending(s)).toEqual(["", ""]);
    await expect.element(s.screen.getByRole("button", { name: "Reposition" })).toBeInTheDocument();
  });

  it("Esc restores the photo, commits nothing and keeps the editor open", async () => {
    const s = await setup({ tasks: [covered("t1", {}, { focusX: 20, focusY: 40 })] });
    await userEvent.click(s.screen.getByRole("button", { name: "Reposition" }));
    await userEvent.keyboard("{ArrowLeft}{ArrowUp}");
    expect(pending(s)).toEqual(["15%", "35%"]);
    await userEvent.keyboard("{Escape}");
    expect(pending(s)).toEqual(["", ""]);
    expect(getComputedStyle(photo(s)).backgroundPosition).toContain("20% 40%");
    expect(coverCalls(s)).toHaveLength(0);
    expect(calls(s, "task.closeEditor")).toHaveLength(0);
    await expect.element(s.screen.getByRole("button", { name: "Reposition" })).toBeInTheDocument();
  });

  /** Drags the Reposition surface from its centre by a fifth of its width left and a quarter of its height down. */
  async function dragSurface(s: Setup) {
    const surface = s.screen.getByRole("button", { name: /^Reposition the cover/ });
    const box = surface.element().getBoundingClientRect();
    await userEvent.dragAndDrop(surface, surface, {
      sourcePosition: { x: box.width / 2, y: box.height / 2 },
      targetPosition: { x: box.width / 2 - box.width / 5, y: box.height / 2 + box.height / 4 },
    });
  }

  it("a drag moves the photo with the pointer and writes nothing; Done commits the session once; one undo restores the point", async () => {
    const s = await setup({ tasks: [covered("t1")] });
    await userEvent.click(s.screen.getByRole("button", { name: "Reposition" }));
    await dragSurface(s);
    expect(coverCalls(s)).toHaveLength(0);
    // Dragged left and down: the photo follows, so more of its right side and its top shows.
    const [px, py] = pending(s).map((v) => parseFloat(v));
    expect(px).toBeGreaterThan(60);
    expect(py).toBeLessThan(35);
    await dragSurface(s); // a second drag in the same session
    await userEvent.keyboard("{ArrowUp}");
    expect(coverCalls(s)).toHaveLength(0);
    await userEvent.click(s.screen.getByRole("button", { name: "Done" }));
    expect(coverCalls(s)).toHaveLength(1);
    expect(coverCalls(s)[0]![1]).toMatchObject({ id: "t1", session: s.session });
    const after = s.engine.tasks.get("t1")!.cover!;
    expect(after.focusX).toBeGreaterThan(px!);
    s.commands.run("app.undo");
    expect(s.engine.tasks.get("t1")!.cover).toMatchObject({ focusX: 50, focusY: 50 });
    expect(s.commands.canUndo).toBe(false);
  });

  it("Esc after a drag writes nothing and shows the point from before the mode", async () => {
    const s = await setup({ tasks: [covered("t1", {}, { focusX: 30, focusY: 60 })] });
    await userEvent.click(s.screen.getByRole("button", { name: "Reposition" }));
    await dragSurface(s);
    expect(pending(s)[0]).not.toBe("");
    await userEvent.keyboard("{Escape}");
    expect(coverCalls(s)).toHaveLength(0);
    expect(pending(s)).toEqual(["", ""]);
    expect(getComputedStyle(photo(s)).backgroundPosition).toContain("30% 60%");
    expect(s.commands.canUndo).toBe(false);
  });

  it("a move to another covered task drops a Reposition under way: nothing is written onto either task", async () => {
    const s = await setup({ tasks: [covered("t1", {}, { focusX: 20 }), covered("t2", {}, { focusX: 70, photoId: "other" })] });
    await userEvent.click(s.screen.getByRole("button", { name: "Reposition" }));
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(pending(s)).toEqual(["30%", "50%"]);
    await s.screen.rerender({ id: "t2" });
    await expect.element(s.screen.getByRole("button", { name: "Reposition" })).toBeInTheDocument();
    expect(s.screen.container.querySelector('button[aria-label^="Reposition the cover"]')).toBeNull();
    expect(pending(s)).toEqual(["", ""]);
    expect(getComputedStyle(photo(s)).backgroundPosition).toContain("70% 50%");
    expect(coverCalls(s)).toHaveLength(0);
  });

  it("a move to another task closes the open picker", async () => {
    const s = await setup({ tasks: [covered("t1"), task("t2", { title: "Other" })], coverRequest: 1 });
    await expect.element(s.screen.getByRole("dialog", { name: "Cover photo" })).toBeVisible();
    // As the host: the request was taken, and the port drops the token on a move to another task.
    await s.screen.rerender({ id: "t2", coverRequest: undefined });
    await expect.poll(() => document.querySelector('[aria-label="Cover photo"]')).toBeNull();
  });

  it("a picker request whose chunk fails to load is taken and says so; a failed preload says nothing", async () => {
    const fail = vi.fn(() => Promise.reject(new Error("offline")));
    const s = await setup({ coverRequest: 1, loadCoverPicker: fail });
    await expect.element(s.screen.getByRole("alert")).toHaveTextContent("Photos could not load.");
    expect(s.oncover).toHaveBeenCalledTimes(1);
    await s.screen.unmount();
    const quiet = await setup({ tasks: [covered("t1")], loadCoverPicker: fail });
    await expect.poll(() => fail.mock.calls.length).toBeGreaterThan(1);
    expect(quiet.screen.container.querySelector('[role="alert"]')).toBeNull();
    expect(quiet.oncover).not.toHaveBeenCalled();
  });

  it("opening ⋯ preloads the picker's chunk", async () => {
    const load = vi.fn(loadCoverPicker);
    const s = await setup({ loadCoverPicker: load });
    expect(load).not.toHaveBeenCalled();
    await userEvent.click(s.screen.getByRole("button", { name: "More actions" }));
    expect(load).toHaveBeenCalledTimes(1);
    await expect.element(s.screen.getByRole("menuitem", { name: "Set cover…" })).toBeVisible();
  });

  it("a cover request opens the picker at the editor's top, focused on its search; the host is told; Esc closes the picker only", async () => {
    const s = await setup({ coverRequest: 1 });
    const picker = s.screen.getByRole("dialog", { name: "Cover photo" });
    await expect.element(picker).toBeVisible();
    await expect.element(picker.getByRole("searchbox", { name: "Search photos" })).toHaveFocus();
    expect(s.oncover).toHaveBeenCalledTimes(1);
    await expect.element(picker.getByRole("button", { name: "Photo by Grace Hopper: Sea" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector('[aria-label="Cover photo"]')).toBeNull();
    expect(calls(s, "task.closeEditor")).toHaveLength(0);
    await expect.element(s.screen.getByRole("textbox", { name: "Task title" })).toBeInTheDocument();

    // A later request opens it again; choosing a photo shows the strip at once (the store change).
    await s.screen.rerender({ coverRequest: 2 });
    await userEvent.click(s.screen.getByRole("button", { name: "Photo by Grace Hopper: Sea" }));
    await expect.element(s.screen.getByRole("img", { name: "Cover photo by Grace Hopper" })).toBeInTheDocument();
    expect(s.oncover).toHaveBeenCalledTimes(2);
  });
});

describe("attachments in the compact editor", () => {
  const A = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d";

  /** The compact editor with one picture in its description, selected. */
  async function selectedPicture(md = `![shot.png](att:${A})`) {
    await page.viewport(1024, 800);
    // The attachments chunk is dynamic only (layering rule `editor-only-dynamic`), as in the app.
    await (await import("./editor/attachments-chunk")).loadAttachments();
    const port = fakePort({ rows: [attachment(A, { kind: AttachmentKind.IMAGE, width: 1600, height: 900, uploadState: UploadState.READY, previewMime: "image/webp" })] });
    const s = await setup({ tasks: [task("t1", { title: "Test", listId: "l1", descriptionMd: md })], attachments: port });
    const el = await description(s);
    await expect.poll(() => el.querySelector(".att-image")).not.toBeNull();
    const tiptap = (el as TiptapEditorHTMLElement).editor!;
    tiptap.commands.focus();
    tiptap.commands.setNodeSelection(0);
    const handles = [...el.querySelector(".att-image")!.querySelectorAll<HTMLElement>(".att-handle")];
    await expect.poll(() => handles.map((h) => getComputedStyle(h).display)).toEqual(["block", "block"]);
    // The scroll box clips at its padding edge (no border).
    const clip = s.screen.container.querySelector(".description")!.getBoundingClientRect();
    const block = el.querySelector(".att-image")!.getBoundingClientRect();
    const more = el.querySelector<HTMLButtonElement>('[aria-label="Image size"]')!;
    const menu = el.querySelector<HTMLElement>(".att-menu")!;
    return { s, el, handles, clip, block, more, menu };
  }

  type Box = { left: number; right: number; top: number; bottom: number };
  const size = (e: Element) => ({ width: Math.round(e.getBoundingClientRect().width), height: Math.round(e.getBoundingClientRect().height) });
  const within = (r: Box, c: Box) => r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom;

  it("a selected picture's outline and resize handles are not clipped by the scrolling description", async () => {
    const { s, handles, clip, block } = await selectedPicture();
    // The outline reaches 4 px past the block (2 px offset + 2 px width).
    const reach = 4;
    expect(within({ left: block.left - reach, right: block.right + reach, top: block.top - reach, bottom: Math.min(block.bottom + reach, clip.bottom) }, clip)).toBe(true);
    for (const h of handles) expect(within(h.getBoundingClientRect(), clip)).toBe(true);
    // The text column does not move: the description's content starts where the title's does.
    const editor = s.screen.container.querySelector(".editor")!;
    expect(Math.round(block.left)).toBe(Math.round(editor.getBoundingClientRect().left + parseFloat(getComputedStyle(editor).paddingLeft)));
  });

  // Owner 2026-12-22: between two blocks without text the cursor is the line that typing makes, not a flat dash.
  it("the cursor between two pictures is a text caret on a line of its own; typing there moves nothing", async () => {
    const shot = `![shot.png](att:${A}?w=33)`;
    const { s, el } = await selectedPicture(`${shot}\n\n${shot}`);
    el.focus();
    await expect.poll(() => document.activeElement).toBe(el);
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => el.querySelector(".ProseMirror-gapcursor")).not.toBeNull();
    const line = el.querySelector(".ProseMirror-gapcursor")!;
    const caret = getComputedStyle(line, "::after");
    expect(parseFloat(caret.height)).toBeGreaterThan(parseFloat(getComputedStyle(el).fontSize));
    expect(parseFloat(caret.width)).toBeLessThan(3);
    const [top, below] = [line.getBoundingClientRect().top, el.lastElementChild!.getBoundingClientRect().top];
    await userEvent.keyboard("Hi");
    await expect.poll(() => el.querySelector(":scope > p")?.textContent).toBe("Hi");
    expect(Math.abs(el.querySelector(":scope > p")!.getBoundingClientRect().top - top)).toBeLessThan(1);
    expect(Math.abs(el.lastElementChild!.getBoundingClientRect().top - below)).toBeLessThan(1);
    await expect.poll(() => s.engine.tasks.get("t1")!.descriptionMd).toBe(`${shot}\n\nHi\n\n${shot}`);
  });

  it("the right handle keeps clear of an overlay scrollbar at the description's right edge", async () => {
    // A tall picture: the description scrolls (macOS draws its scrollbar over the box's right ~15 px).
    const { el, clip } = await selectedPicture(`![shot.png](att:${A}?w=100)`);
    const right = el.querySelector(".att-handle-right")!.getBoundingClientRect();
    expect(clip.right - right.right).toBeGreaterThanOrEqual(15);
    expect(size(el.querySelector(".att-handle-right")!)).toEqual({ width: 10, height: 42 });
  });

  it("at Small, the toolbar stays inside the description and the '⋯' menu opens whole, over everything", async () => {
    const { el, more, menu } = await selectedPicture(`![shot.png](att:${A}?w=33)`);
    const clip = el.closest(".description")!.getBoundingClientRect();
    for (const b of el.querySelectorAll(".att-bar .att-btn")) expect(within(b.getBoundingClientRect(), clip)).toBe(true);
    // The toolbar stands outside the narrow picture, to its right at its top: it covers neither the picture nor its right handle.
    const bar = el.querySelector(".att-bar")!.getBoundingClientRect();
    const pic = el.querySelector(".att-image")!.getBoundingClientRect();
    expect(bar.left).toBeGreaterThanOrEqual(pic.right);
    expect(bar.left).toBeGreaterThanOrEqual(el.querySelector(".att-handle-right")!.getBoundingClientRect().right);
    expect(Math.round(bar.top)).toBe(Math.round(pic.top));
    // Its handles are smaller than a wide picture's (10 × 42 px with their border).
    for (const h of el.querySelectorAll(".att-handle")) expect(size(h)).toEqual({ width: 6, height: 24 });
    await userEvent.click(more);
    await expect.poll(() => menu.matches(":popover-open")).toBe(true);
    const m = menu.getBoundingClientRect();
    const b = more.getBoundingClientRect();
    expect(within(m, { left: 0, top: 0, right: innerWidth, bottom: innerHeight })).toBe(true);
    // Under its button, right edges aligned, unless that would cross the viewport's left edge (8 px inset).
    expect(m.top).toBeGreaterThanOrEqual(b.bottom);
    expect(Math.round(m.right) === Math.round(b.right) || Math.round(m.left) === 8).toBe(true);
    // A second press closes it; a size closes it too.
    await userEvent.click(more);
    await expect.poll(() => menu.matches(":popover-open")).toBe(false);
    await userEvent.click(more);
    await userEvent.click([...menu.querySelectorAll<HTMLButtonElement>(".att-item")].find((i) => i.textContent === "Medium")!);
    await expect.poll(() => menu.matches(":popover-open")).toBe(false);
  });
});

describe("TaskEditor note (notes spec §5.2)", () => {
  // Convert's step is a lazy chunk: loaded, a conversion is synchronous (as `app` has it after its idle preload).
  beforeAll(() => loadConvert());
  const note = () => [task("n1", { title: "Ideas", listId: "l1", status: TaskStatus.NOTE, descriptionMd: "loose thoughts" })];

  it.each<EditorMode>(["compact", "full"])("%s: the bar shows the note mark in the checkbox's place, with no schedule chip and no priority flag", async (mode) => {
    const s = await setup({ tasks: note(), id: "n1", mode });
    await expect.element(s.screen.getByRole("img", { name: "Note" })).toBeVisible();
    const c = s.screen.container;
    expect(c.querySelector('input[type="checkbox"]')).toBeNull();
    expect(c.querySelector('[aria-label^="Schedule:"]')).toBeNull();
    expect(c.querySelector('[aria-label^="Priority:"]')).toBeNull();
    expect(c.querySelector(".strip")).toBeNull();
    if (mode === "full") {
      // Close stays at the bar's end (a phone's sheet; a wide screen shows none)
      await page.viewport(390, 800);
      const close = s.screen.getByRole("button", { name: "Close" }).element().getBoundingClientRect();
      const bar = c.querySelector(".bar")!.getBoundingClientRect();
      expect(close.right).toBeGreaterThan(bar.right - 40);
    }
  });

  it.each<EditorMode>(["compact", "full"])("%s: the title, the description, the tags, the list and ⋯ stay, and ⋯ offers Convert to task", async (mode) => {
    const s = await setup({ tasks: note(), id: "n1", mode });
    await expect.element(s.screen.getByRole("textbox", { name: "Task title" })).toHaveValue("Ideas");
    await expect.element(s.screen.getByRole("button", { name: "List: Inbox" })).toBeVisible();
    await expect.element(s.screen.getByRole("textbox", { name: "Add subtask" })).toBeVisible();
    await expect.poll(() => s.screen.container.querySelector('[contenteditable="true"]')).not.toBeNull();
    if (mode === "compact") await expect.element(s.screen.getByRole("button", { name: "Expand" })).toBeVisible();
    await userEvent.click(s.screen.getByRole("button", { name: "More actions" }));
    await expect.element(s.screen.getByRole("menuitem", { name: "Convert to task" })).toBeVisible();
    expect([...document.querySelectorAll('[role="menuitem"]')].some((i) => /Convert to note/.test(i.textContent ?? ""))).toBe(false);
    expect(document.querySelector('[role="group"][aria-label="Priority"]')).toBeNull();
  });

  it("a task keeps its checkbox, schedule chip and flag", async () => {
    const s = await setup();
    await expect.element(s.screen.getByRole("checkbox", { name: "Complete Buy a gift" })).toBeVisible();
    await expect.element(s.screen.getByRole("button", { name: /^Schedule: / })).toBeVisible();
    await expect.element(s.screen.getByRole("button", { name: "Priority: None" })).toBeVisible();
    expect(s.screen.container.querySelector('[aria-label="Note"]')).toBeNull();
  });

  it("a note subtask shows the mark where a checkbox would be, is no checkbox, and counts in no progress", async () => {
    const tasks = [
      task("p", { title: "Parent", listId: "l1", sortKey: "a", status: TaskStatus.TODO }),
      task("a", { title: "Pick one", parentTaskId: "p", sortKey: "a", status: TaskStatus.TODO }),
      task("b", { title: "Done one", parentTaskId: "p", sortKey: "b", status: TaskStatus.DONE }),
      task("n", { title: "A thought", parentTaskId: "p", sortKey: "c", status: TaskStatus.NOTE }),
    ];
    const s = await setup({ tasks, id: "p" });
    const section = s.screen.getByRole("region", { name: /Subtasks/ });
    await expect.poll(() => heading(section.element())).toBe("Subtasks 1/2");
    const li = [...section.element().querySelectorAll("li")].find((l) => l.textContent?.includes("A thought"))!;
    expect(li.querySelector('[role="img"][aria-label="Note"]')).not.toBeNull();
    expect(li.querySelector('input[type="checkbox"]')).toBeNull();
    expect(section.element().querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    // the note still opens like any subtask
    await userEvent.click(s.screen.getByRole("button", { name: "A thought" }));
    expect(s.onnavigate).toHaveBeenCalledWith("n");
  });

  it.each<EditorMode>(["compact", "full"])("%s: a task that becomes a note closes the priority menu of the vanished flag", async (mode) => {
    const s = await setup({ mode });
    await userEvent.click(s.screen.getByRole("button", { name: "Priority: None" }));
    await expect.element(s.screen.getByRole("menuitemradio", { name: "Priority: High" })).toBeVisible();
    expect(s.commands.run("task.toNote", { id: "t1" })).toBe("ran");
    await expect.element(s.screen.getByRole("img", { name: "Note" })).toBeVisible();
    await expect.poll(() => document.querySelector('[role="menuitemradio"]')).toBeNull();
    // Converted back, the flag shows again with its menu closed.
    expect(s.commands.run("task.toTask", { id: "t1" })).toBe("ran");
    await expect.element(s.screen.getByRole("button", { name: "Priority: None" })).toBeVisible();
    expect(document.querySelector('[role="menuitemradio"]')).toBeNull();
  });

  it.each<EditorMode>(["compact", "full"])("%s: the date panel does not come back when a note is converted back (here or by a remote delta)", async (mode) => {
    const s = await setup({ mode });
    await userEvent.click(s.screen.getByRole("button", { name: /^Schedule: / }));
    await expect.poll(() => s.screen.container.querySelector(".panel")).not.toBeNull();
    // A remote delta: the row changes under the open editor, no command of this tab.
    s.engine.mutate([mut("x1", Op.UPDATE, "t1", { task: { status: TaskStatus.NOTE }, paths: ["status"] })]);
    await expect.poll(() => s.screen.container.querySelector('[role="img"][aria-label="Note"]')).not.toBeNull();
    expect(s.screen.container.querySelector(".panel")).toBeNull();
    expect(s.commands.run("task.toTask", { id: "t1" })).toBe("ran");
    const chip = s.screen.getByRole("button", { name: /^Schedule: / });
    await expect.element(chip).toHaveAttribute("aria-expanded", "false");
    expect(s.screen.container.querySelector(".panel")).toBeNull();
  });

  it("a parent with only notes under it shows no 0/0 count", async () => {
    const tasks = [task("p", { title: "Parent", listId: "l1", status: TaskStatus.TODO }), task("n", { title: "A thought", parentTaskId: "p", status: TaskStatus.NOTE })];
    const s = await setup({ tasks, id: "p" });
    const section = s.screen.getByRole("region", { name: /Subtasks/ });
    await expect.poll(() => heading(section.element())).toBe("Subtasks");
  });
});
