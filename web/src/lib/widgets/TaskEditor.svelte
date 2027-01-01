<script module lang="ts">
  // The date panel is its own lazy chunk (task covers merge, ruling M1): `SchedulePanel` with its
  // transitions, `MonthGrid` and `TimeField` keep the `task-editor` chunk within its budget. It starts
  // loading with this module, i.e. with the editor's chunk, so a chip press rarely waits for it (the
  // pattern of the panel's repeat and reminders sections). A failed import is forgotten, so the next
  // press tries again.
  let schedulePanel: Promise<typeof import("./SchedulePanel.svelte")> | undefined;
  function loadSchedulePanel() {
    schedulePanel ??= import("./SchedulePanel.svelte").catch((e: unknown) => {
      schedulePanel = undefined;
      throw e;
    });
    return schedulePanel;
  }
  loadSchedulePanel().catch(() => {});
</script>

<script lang="ts">
  import { tick, untrack } from "svelte";
  import { t as tr, lang, tn, tc } from "../core/i18n";
  import { isApplePlatform, matchesShortcut, type Commands, type CommandId, type EditorMode } from "../commands";
  import { dateOfEpochDay, deviceZone, epochDayOfIso, formatDay, localDay, nowInstant } from "../core/time";
  import { plainTitle } from "../core/title-links";
  import { hasTitleLinks, parseTitleLinks } from "../core/title-links-parse";
  import { coverStyle, shownCover } from "../model/cover";
  import { END_INDEX, type DragItem } from "../model/drop";
  import { goalProgress, goalsInOrder, liveGoal } from "../model/goal";
  import { hueOf } from "../model/list";
  import { listTitle } from "../model/list-name";
  import type { Notifications } from "../model/notifications.svelte";
  import { repeatLabel } from "../model/recurrence";
  import { currentOccurrence, isOccurrence, occurrenceDayIn, seriesOf } from "../model/repeat";
  import { scheduleLabel, scheduleOf } from "../model/schedule";
  import { preferences } from "../model/settings";
  import type { HeadingFolds } from "../model/heading-folds";
  import { fitsDescription, isClosed, isNote, isWontDo, type Priority } from "../model/task";
  import type { SyncEngine, Task } from "../sync";
  import { celebrating, Checkbox, Icon, IconButton, NoteMark } from "../ui";
  import CommandMenu from "./CommandMenu.svelte";
  import { filterLists, listEntries } from "./list-filter";
  import PickerPopover, { type PickerOption } from "./PickerPopover.svelte";
  import SubtaskList from "./SubtaskList.svelte";
  import TagField from "./TagField.svelte";
  import { FLAG } from "./menu-icons";
  import { BELL, EDIT_2, EXTERNAL_LINK, MAXIMIZE_2 } from "./task-editor-icons";
  import type { DropZones } from "./drag";
  import { taskMenuEntries } from "./TaskRow.svelte";
  import type * as EditorModule from "./editor";
  import type * as CoverPickerModule from "./cover-picker";
  import type { AttachmentsPort, Where } from "./editor/attachments/port";

  // The task editor (spec M2c §6.2–§6.5): the same content in both sizes, hosted by `app` in a
  // `ui/Popover` (compact) or a `Dialog size="lg" sheet` (full). Every control runs a command; the
  // widget holds only transient state (the title being typed, an open menu, the description's
  // pending save). The description's TipTap chunk comes from `loadEditor()` (a dynamic import);
  // until it resolves the stored markdown shows read-only. Saving the description: after a 1 s
  // pause in typing, on blur, on `flush()` (the host's close / re-target, `Esc`, `×`, `⤢`, a
  // navigation from here) and on `pagehide` / `visibilitychange` to hidden (an `engine.onHide`
  // hook, which runs before the engine's own flush to IndexedDB, ADR 0010); only when the user
  // edited it and the markdown differs from the stored text (Review Focus 1), as
  // `task.setDescription` with `session`, so one session is one undo step (ADR 0008). The host owns
  // the session (minted when the editor opens or moves to another task, ruling R5), so it survives a
  // remount from compact to full. `titleId`: the title field's id (the full dialog is named by it).
  // A cover (task cover spec §4, A16, A17): a strip at the top (120 px compact, 200 px full; `role="img"`
  // named by the photographer), the head's buttons on dark chips over it; its credit, Change and
  // Reposition, and the picker come from `loadCoverPicker()` (a lazy chunk, loaded when the editor
  // shows a cover, when `⋯` opens and at a picker request), so this chunk keeps only the bare strip.
  let {
    engine,
    commands,
    notifications,
    id,
    mode,
    session,
    takeFocus = true,
    userId,
    titleId,
    occurrence,
    loadEditor,
    loadCoverPicker,
    coverRequest,
    oncover,
    onnavigate,
    zones,
    ondragout,
    attachments,
    folds,
    isCollapsed,
    picked,
    onunpick,
  }: {
    engine: SyncEngine;
    commands: Commands;
    notifications: Notifications;
    id: string;
    mode: EditorMode;
    session: string;
    /** Whether a re-target (a new `id`) moves focus to the title; false for `j` / `k` (M4c A11). The open itself always does; `"title"`: also on a titled task (Rename, 2026-11-22). */
    takeFocus?: boolean | "title";
    /** Whose preferences (clock, week start, default duration) the schedule uses; `undefined` while unknown. */
    userId: string | undefined;
    titleId?: string;
    /**
     * An upcoming occurrence of the series (`YYYY-MM-DD`) the editor was opened from (M5b A38): its
     * line shows, the checkbox completes it and `⋯` skips or detaches it. The fields edited are the series'.
     */
    occurrence?: string;
    loadEditor: () => Promise<typeof EditorModule>;
    loadCoverPicker: () => Promise<typeof CoverPickerModule>;
    /** A picker request not yet taken (the port's token, task cover A16): opens the picker, then `oncover` tells the host it was taken. */
    coverRequest?: number;
    oncover?: () => void;
    onnavigate: (id: string) => void;
    /**
     * The app's drop zones (subtask-drag spec): a subtask dragged out of the compact editor drops on
     * the calendar or the sidebar. The full editor offers none (it covers both panes).
     */
    zones?: DropZones<DragItem>;
    /** A subtask drag is over a drop zone (`true`) or no longer (`false`): the host fades the popover. */
    ondragout?: (out: boolean) => void;
    /** The description's attachments (M5d A28; the app builds it): paste and drop of files while on. */
    attachments?: AttachmentsPort;
    /** This device's folded headings of descriptions (owner 2026-11-24); without it folds last while the field does. */
    folds?: HeadingFolds;
    /** The device's collapsed keys (`ctx.view.isCollapsed`), for the subtask list folded to its heading. */
    isCollapsed: (key: string) => boolean;
    /** The subtasks selected in the list (the selection's `editor` items, owner 2026-12-11). */
    picked?: ReadonlySet<string>;
    /** Drops the selected subtasks from the selection: the first `Esc` while some are selected. */
    onunpick?: () => void;
  } = $props();

  /** The only shortcuts the editor routes itself (spec §6.5), see `onKeydown`. */
  const HISTORY: ReadonlySet<CommandId> = new Set<CommandId>(["app.undo", "app.redo"]);
  /** Duplicate (`⌘D`), which the editor routes itself after saving (duplicate tasks spec §5.4). */
  const DUPLICATE: ReadonlySet<CommandId> = new Set<CommandId>(["task.duplicate"]);
  /** The description's save delay after the last keystroke (spec §6.5). */
  const SAVE_DELAY_MS = 1000;
  const PRIORITY_TITLES: Record<Priority, string> = { 3: tr("Priority: High"), 2: tr("Priority: Medium"), 1: tr("Priority: Low"), 0: tr("Priority: None") };
  const PRIORITY_TONES = { 3: "red", 2: "amber", 1: "blue" } as const;
  const apple = isApplePlatform();

  const live = (t: Task | undefined) => (t !== undefined && !t.deletedAt ? t : undefined);
  const task = $derived(live(engine.tasks.get(id)));
  // Closed (done or won't do): the box checked, the title muted; a won't-do task's box is the ✕ and reopens it (Won't do 2026-11-22).
  const done = $derived(task !== undefined && isClosed(task));
  const wontDo = $derived(task !== undefined && isWontDo(task));
  // A note (notes spec §5.2): the mark replaces the checkbox, and it has no schedule chip, reminders, repeat or priority.
  const note = $derived(task !== undefined && isNote(task));
  const scheduleText = $derived(task ? scheduleLabel(scheduleOf(task), deviceZone(), preferences(engine, userId).hour12, localDay(nowInstant(), deviceZone())) : "");
  // A repeating task: the chip's label, and the occurrence the editor stands at when it is an upcoming one (a stale one is the series).
  // Only a series gets the repeat mark (A11): a done task that kept its rule, or one the runtime cannot read, shows none.
  const series = $derived(task === undefined ? undefined : seriesOf(task));
  const repeatText = $derived(series === undefined ? "" : repeatLabel(series.rule));
  const occ = $derived(task !== undefined && occurrence !== undefined && occurrence !== currentOccurrence(task) && isOccurrence(task, occurrence) ? occurrence : undefined);
  // On the device's clock (M6): a timed occurrence's date is its start's local date, as its card is drawn.
  const occText = $derived(occ === undefined || series === undefined ? "" : formatDay(dateOfEpochDay(occurrenceDayIn(series, epochDayOfIso(occ)!, deviceZone())), "chip"));
  // M5c A26: the chip's bell and name say how many reminders the task has.
  const reminderCount = $derived(task?.reminders.length ?? 0);
  const priority = $derived((task?.priority ?? 0) as Priority);
  const list = $derived(task ? engine.lists.get(task.listId) : undefined);
  // The cover the strip shows: the task's own, else its list's (list covers spec §4.3).
  const cover = $derived(task ? shownCover(task, list) : undefined);
  // The live ancestors, root first (cycle-safe).
  const ancestors = $derived.by(() => {
    const out: Task[] = [];
    for (let p = live(engine.tasks.get(task?.parentTaskId ?? "")); p && p.id !== id && !out.includes(p); p = live(engine.tasks.get(p.parentTaskId))) {
      out.unshift(p);
    }
    return out;
  });

  let titleEl = $state<HTMLTextAreaElement>();
  let draft = $state("");
  // Active edit mode for titles that contain clickable links (spec 2026-12-02-task-links-design.md).
  let editingTitle = $state(false);
  // The user typed in the title since it was last committed, cancelled or re-targeted.
  let titleEdited = false;
  let titleFor = "";
  const titleSegments = $derived(parseTitleLinks(draft));
  const showLinkTitle = $derived(!editingTitle && hasTitleLinks(draft));
  // Without access (billing spec §5.4) the editor reads only: the title, the description and the subtasks' add field
  // take no input, so nobody types into a dead end; its controls run commands, which the runner refuses ("paywall").
  const canEdit = $derived(commands.canEdit);
  // Access ending while the user types (the timer at its end): the title and the description typed before it are
  // saved through `runSaved`, which the server holds until access returns, then the fields read only.
  let couldEdit: boolean | undefined; // undefined until the first run
  $effect(() => {
    if (couldEdit === true && !canEdit) {
      if (titleEdited) commitTitle(true);
      flush(true);
    }
    couldEdit = canEdit;
  });
  const cleanTitle = $derived(task ? plainTitle(task.title) : "");
  const startsWithEmoji = (s: string) => /^\p{Extended_Pictographic}/u.test(s.trimStart());
  let menu = $state<{ kind: "more" | "priority"; anchor: HTMLElement } | undefined>();
  let picker = $state<{ kind: "list" | "goal"; anchor: HTMLElement } | undefined>();
  let pickerQuery = $state("");
  let moreAnchor = $state<HTMLSpanElement>();
  let priorityChip = $state<HTMLButtonElement>();
  let listChip = $state<HTMLButtonElement>();
  let goalChip = $state<HTMLButtonElement>();
  // A link to a trashed or missing goal reads as none (a dangling link is never an error).
  const goal = $derived(liveGoal(engine, task?.goalId));
  let scheduleChip = $state<HTMLButtonElement>();
  let scheduleOpen = $state(false);
  let scheduleFor = "";
  let coverModule = $state.raw<typeof CoverPickerModule>();
  let coverFailed = $state(false);

  // The cover chunk (retried at the next need; the bare strip shows meanwhile). A failure while a picker
  // request waits takes the request (a later load must not pop the picker open) and says so.
  const loadCover = () =>
    loadCoverPicker().then(
      (m) => (coverModule = m),
      () => {
        if (coverRequest !== undefined) {
          oncover?.();
          coverFailed = true;
        }
      },
    );
  $effect(() => {
    if ((cover || coverRequest !== undefined) && !coverModule) void loadCover();
  });

  // The panel belongs to one task: a re-target (subtask navigation, a breadcrumb) closes it, so it
  // never keeps the previous task's month or range anchor. Before the render, so the panel is gone
  // before it could see the new id.
  $effect.pre(() => {
    const target = id;
    untrack(() => {
      if (target !== scheduleFor) {
        scheduleOpen = false;
        picker = undefined;
      }
      scheduleFor = target;
    });
  });

  // A task that becomes a note (here or by a remote delta) has no flag and no date panel: a priority menu anchored
  // to the vanished flag closes, and the panel does not come back when the task is converted back.
  $effect.pre(() => {
    if (!note) return;
    untrack(() => {
      scheduleOpen = false;
      if (menu?.kind === "priority") menu = undefined;
    });
  });

  let editorModule = $state.raw<typeof EditorModule>();
  let description = $state<ReturnType<typeof EditorModule.MarkdownEditor>>();
  let descriptionEl = $state<HTMLDivElement>();
  /** Files that came before the description's field mounted (A26: they go to its end once it has). */
  const held: [File[], Where][] = [];

  // A copy from an Office app (Excel, Word, Keynote) puts an image of the selection beside its text: a
  // single image with real text pastes the text. Not text: HTML that is only markup (a browser's "Copy
  // image" is `<img src>`), or `text/plain` that is the file's name (a file copied in Finder).
  const realText = (d: DataTransfer, name: string) => {
    const plain = d.getData("text/plain").trim();
    return /\S/.test(d.getData("text/html").replace(/<(style|script)[\s\S]*?<\/\1>|<!--[\s\S]*?-->|<[^>]*>|&nbsp;/gi, "")) || (plain !== "" && plain !== name);
  };
  // Pasted or dropped files (M5d A26, §7.1), caught on the way down so the field never sees them: in
  // the description at the caret or the drop point; from the title, a chip, or before the field has
  // mounted, at its end. Only the files are taken here (synchronously, while the event lives); the
  // attachments chunk inserts them.
  function onFiles(e: ClipboardEvent | DragEvent) {
    const data = "clipboardData" in e ? e.clipboardData : e.dataTransfer;
    const files = data?.files;
    if (!files?.length || !attachments?.enabled()) return;
    if (e.type === "paste" && files.length === 1 && files[0]!.type.startsWith("image/") && realText(data!, files[0]!.name)) return;
    e.preventDefault();
    const inside = description && e.target instanceof Node && descriptionEl?.contains(e.target);
    held.push([[...files], !inside ? "end" : "clientX" in e ? { x: e.clientX, y: e.clientY } : "caret"]);
    flushFiles();
  }
  const flushFiles = () => description && held.splice(0).forEach(([f, at]) => description!.attach(f, at));
  $effect(flushFiles);
  let tooLong = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  // The title follows the store unless the user edited it (a re-target always resets it), so a
  // remote rename shows in a focused, untouched title and is never written back over.
  $effect.pre(() => {
    const title = task?.title ?? "";
    const target = id;
    untrack(() => {
      if (target !== titleFor) {
        titleEdited = false;
        editingTitle = false;
      }
      if (!titleEdited) draft = title;
      titleFor = target;
    });
  });

  function focusTitleField() {
    if (!titleEl) return;
    titleEl.focus({ preventScroll: true });
    titleEl.setSelectionRange(titleEl.value.length, titleEl.value.length);
  }

  function startEditTitle() {
    if (!canEdit) return;
    editingTitle = true;
    void tick().then(focusTitleField);
  }

  function onTitleViewClick(e: MouseEvent) {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    if ((e.target as Element | null)?.closest("a, button")) return;
    startEditTitle();
  }

  // Focus goes to the title on open and on a re-target (spec §6.2) only when the task has no title
  // yet (owner, 2026-11-18: an open of a titled task moves no focus, so the opener (a card, a row)
  // keeps it and its keys, `⌫` deletes, `x` completes, work at once; ⋯ → Rename focuses the title, and an open for a
  // rename (`takeFocus` "title": a task the sidebar hides, from the calendar's task menu or `⌘K`) focuses it on open);
  // never on a re-target by `j` / `k` (`takeFocus` false, M4c A11: focus stays on the stepped item,
  // so the next key keeps walking), and again when `takeFocus` turns true on the same task (an open
  // of the shown task); a microtask, so it lands after the host's own focus handling of the same mount.
  let opened = false;
  $effect(() => {
    // Both `id` and `takeFocus` are read on every run (tracked): `id` is never empty. The title is
    // read untracked: typing one must not move focus.
    if (id && !takeFocus && opened) return;
    opened = true;
    if (takeFocus !== "title" && untrack(() => task?.title.trim() ?? "") !== "") return;
    if (untrack(() => showLinkTitle)) {
      startEditTitle();
    } else {
      queueMicrotask(focusTitleField);
    }
  });

  // Without `field-sizing: content` the title grows by script.
  const sizesItself = typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");
  $effect(() => {
    void draft;
    if (sizesItself || !titleEl) return;
    titleEl.style.height = "auto";
    titleEl.style.height = `${titleEl.scrollHeight}px`;
  });

  $effect(() => {
    let alive = true;
    loadEditor().then(
      (m) => {
        if (alive) editorModule = m;
      },
      // A chunk that fails to load leaves the description read-only; the app keeps working.
      () => {},
    );
    return () => {
      alive = false;
    };
  });

  // A re-target ends the old session's pending save (the host flushed before it).
  $effect.pre(() => {
    void id;
    return () => {
      clearTimeout(timer);
      timer = undefined;
      tooLong = false;
    };
  });

  // Page hide saves through the engine's hook: it runs before the engine's flush (ADR 0010). The
  // page may be going away, so a title being typed is committed too (a tab that comes back shows
  // the stored, normalised title).
  $effect(() => {
    const off = engine.onHide(() => {
      if (titleEdited) commitTitle();
      flush();
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  });

  /** A file picker or the recorder at the description's caret (M5d A33: the `task.attachFile` and `task.recordVoice` commands, through the host). */
  export function pick(kind: "file" | "voice") {
    description?.pick(kind);
  }

  /**
   * Saves the description now when the user edited it and the markdown differs from the stored
   * text; above the limit it shows the error instead. Never call it inside a running command.
   */
  export function flush(saved?: true) {
    clearTimeout(timer);
    timer = undefined;
    const t = task;
    if (!t || !description?.isDirty()) return;
    const md = description.getMarkdown();
    if (md === t.descriptionMd) {
      tooLong = false;
      return;
    }
    tooLong = !fitsDescription(md);
    if (!tooLong) (saved === true ? commands.runSaved : commands.run)("task.setDescription", { id: t.id, md, session });
  }

  // A blur may fire inside a running command that moves the focus synchronously; saving then would
  // nest `commands.run` (ADR 0005), so the blur save waits for a microtask.
  function onDescriptionBlur() {
    queueMicrotask(() => flush());
  }

  function onDescriptionUpdate() {
    clearTimeout(timer);
    timer = setTimeout(() => flush(), SAVE_DELAY_MS);
  }

  function close() {
    flush();
    commands.run("task.closeEditor");
  }

  // Expanding remounts the editor in the host's dialog: a title being typed (`mod+Enter` from the
  // title does not blur it) is committed first. Not in `flush()`: the 1 s description timer calls
  // that and would trim a title mid-typing.
  function expand() {
    if (titleEdited) commitTitle();
    flush();
    commands.run("task.expandEditor");
  }

  function navigate(target: string) {
    flush();
    onnavigate(target);
  }

  // Only an edited title is a rename; an emptied or unchanged one is not (`task.rename` is
  // unavailable). Either way the field then shows the stored title (normalised by the rename).
  function commitTitle(saved?: true) {
    if (!task) return;
    const edited = titleEdited;
    titleEdited = false;
    editingTitle = false;
    if (edited && draft !== task.title) (saved === true ? commands.runSaved : commands.run)("task.rename", { id: task.id, title: draft });
    draft = task.title;
  }

  // One line of text: a pasted newline becomes a space.
  function onTitleInput(e: Event & { currentTarget: HTMLTextAreaElement }) {
    titleEdited = true;
    draft = e.currentTarget.value.replace(/\r?\n|\r/g, " ");
  }

  function onTitleKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      // Enter ends the edit: the title is committed and gives up focus.
      e.preventDefault();
      commitTitle();
      titleEl?.blur();
      // To the dialog, not to the page behind it: the next `Esc` is for the editor.
      if (mode === "full") titleEl?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
    } else if (e.key === "Escape" && task && draft !== task.title) {
      // Cancelling the typed title is the inner layer; an unchanged title lets `Esc` close the editor.
      e.preventDefault();
      e.stopPropagation();
      titleEdited = false;
      editingTitle = false;
      draft = task.title;
    }
  }

  const isMod = (e: KeyboardEvent) => (apple ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey;

  // `mod+Enter` expands; caught on the way down, before TipTap's own `mod+Enter` (a hard break).
  function onKeydownCapture(e: KeyboardEvent) {
    if (mode !== "compact" || e.isComposing || e.key !== "Enter" || !isMod(e)) return;
    e.preventDefault();
    e.stopPropagation();
    expand();
  }

  // `Esc` that no inner layer took closes. The inner layers (a menu, the tag field, the `/` menu,
  // the title being edited, the subtask field with text) stop its propagation; `defaultPrevented`
  // tells nothing here, since ProseMirror prevents every `Esc` pressed in the description.
  function onKeydown(e: KeyboardEvent) {
    // `⌘D` (duplicate tasks spec §5.4): the title being typed and the description's pending text are
    // saved first (two ordinary commands, the description's coalescing with its typing session), so
    // the copy holds what the user sees; routed here, so it works in the modal full dialog too.
    if (!e.defaultPrevented && !e.isComposing && commands.bindings("task.duplicate").some((b) => matchesShortcut(e, b.shortcut, apple))) {
      commitTitle();
      flush();
      if (commands.handleKey(e, DUPLICATE)) e.stopPropagation();
      return;
    }
    // `⌘Z` / `⇧⌘Z` outside the text fields (`data-app-undo` on the root, see the keymap) are the
    // app's undo and redo, also in the modal full dialog where `Shell` drops every shortcut and in
    // the popover's `role=dialog`; in the description and the inputs they stay the field's own.
    if (!e.defaultPrevented && commands.handleKey(e, HISTORY)) {
      e.stopPropagation();
      return;
    }
    // A `Tab` the description used (a list item nested) stays here: `Dialog`'s focus trap would
    // otherwise move the focus as well. An unused `Tab` moves the focus as usual.
    if (e.key === "Tab" && e.defaultPrevented) {
      e.stopPropagation();
      return;
    }
    if (e.key !== "Escape" || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    // Selected subtasks are the inner layer: the first `Esc` drops them, the next one closes.
    if (picked !== undefined && picked.size > 0 && onunpick) return onunpick();
    close();
  }

  function toggleMenu(kind: "more" | "priority", anchor: HTMLElement | undefined) {
    if (kind === "more") void loadCover(); // its "Set cover…" opens the picker (A29)
    picker = undefined;
    menu = menu?.kind === kind || !anchor ? undefined : { kind, anchor };
  }

  function togglePicker(kind: "list" | "goal", anchor: HTMLElement | undefined) {
    menu = undefined;
    scheduleOpen = false;
    pickerQuery = "";
    picker = picker?.kind === kind || !anchor ? undefined : { kind, anchor };
  }

  const pickerOptions = $derived.by((): PickerOption[] => {
    if (!task || !picker) return [];
    const q = pickerQuery.trim().toLowerCase();
    const filtering = q !== "";
    if (picker.kind === "list") {
      // A subtask picked here un-nests to top-level in the chosen list, so its parent's list is not marked current.
      const currentId = task.parentTaskId === "" ? task.listId : undefined;
      return filterLists(listEntries(engine), pickerQuery).map((e) => ({
        id: e.id,
        label: e.name,
        meta: filtering ? e.path.join(" / ") : undefined,
        depth: filtering ? 1 : e.depth,
        dot: `var(--pop-${hueOf(engine.lists.get(e.id)?.color ?? "")}-ink)`,
        current: e.id === currentId,
      }));
    }
    const goals = goalsInOrder(engine).filter((g) => !filtering || g.title.toLowerCase().includes(q));
    const out: PickerOption[] = goals.map((g) => {
      const { progress } = goalProgress(engine, g);
      return {
        id: g.id,
        label: g.title,
        meta: `${Math.round(progress * 100)}%`,
        ring: { progress, color: hueOf(g.color) },
        current: goal?.id === g.id,
      };
    });
    if (!filtering || tc("goal", "None").toLowerCase().includes(q)) {
      out.push({ id: "", label: tc("goal", "None"), current: goal === undefined, muted: true });
    }
    return out;
  });

  function pickOption(pickedId: string) {
    if (!task || !picker) return;
    const kind = picker.kind;
    picker = undefined;
    if (kind === "list") {
      commands.run("task.move", { id: task.id, listId: pickedId, parentId: null, index: END_INDEX });
    } else {
      commands.run("task.setGoal", { taskIds: [task.id], goalId: pickedId });
    }
  }

  const PRIORITIES = [3, 2, 1, 0] as const;
  const menuEntries = $derived.by(() => {
    if (!task || !menu) return [];
    if (menu.kind === "more") return taskMenuEntries(task, occ);
    return PRIORITIES.map((p) => ({ id: "task.setPriority" as const, args: { id: task.id, priority: p }, checked: priority === p }));
  });
</script>

{#if task}
  <div class="editor" class:full={mode === "full"} role="presentation" data-app-undo onkeydown={onKeydown} onkeydowncapture={onKeydownCapture} onpastecapture={onFiles} ondropcapture={onFiles} ondragover={(e) => attachments?.enabled() && e.dataTransfer?.types.includes("Files") && e.preventDefault()}>
    {#if cover}
      <div class="strip" role="img" aria-label={cover.authorName ? tr("Cover photo by {name}", { name: cover.authorName }) : tr("Cover photo")} style={coverStyle(cover, "editor")}></div>
    {/if}
    {#if coverModule}
      <!-- The strip's controls (laid over it) and the picker, once their chunk has loaded. -->
      <coverModule.EditorCover {task} {list} {commands} {session} {mode} request={coverRequest} {oncover} />
    {:else if coverFailed}
      <p class="error" role="alert">{tr("Photos could not load.")}</p>
    {/if}

    <!-- The bar: done and when, then expand and more; the breadcrumbs, title and content under it. -->
    <div class="bar" class:top={cover === undefined && !coverFailed}>
      {#if note}
        <NoteMark />
      {:else}
        {#key task.id}
          <Checkbox
            checked={done && occ === undefined}
            mark={wontDo && occ === undefined ? "cross" : "check"}
            flash={celebrating(id) && !done}
            tone={PRIORITY_TONES[priority as 1 | 2 | 3]}
            label={occ !== undefined ? tr("Complete {name} on {date}", { name: cleanTitle, date: occText }) : wontDo ? tr("Reopen {name}", { name: cleanTitle }) : done ? tr("Mark {name} as not done", { name: cleanTitle }) : tr("Complete {name}", { name: cleanTitle })}
            onchange={() => commands.run("task.toggleDone", occ === undefined ? { id: task.id } : { id: task.id, occurrence: occ })}
          />
        {/key}
        <button
          bind:this={scheduleChip}
          type="button"
          class="chip when"
          aria-label={[
            tr("Schedule: {when}", { when: scheduleText }),
            ...(repeatText === "" ? [] : [tr("repeats {rule}", { rule: lang() === "en" ? repeatText.toLowerCase() : repeatText })]),
            ...(reminderCount === 0 ? [] : [tn(reminderCount, "{n} reminder", "{n} reminders")]),
          ].join(", ")}
          aria-haspopup="dialog"
          aria-expanded={scheduleOpen}
          onclick={() => (scheduleOpen = !scheduleOpen)}
        >
          <Icon name="calendar" size={14} /><span class="when-text">{scheduleText}</span>{#if repeatText !== ""}<span class="repeat">&#32;· <Icon name="repeat" size={14} />{repeatText}</span>{/if}{#if reminderCount > 0}<Icon paths={BELL} size={14} />{/if}
        </button>
      {/if}
      <!-- The box's own actions, ⋯ in the corner (owner 2026-12-22); Delete is in its menu, away from a habitual "close". -->
      <span class="grow"></span>
      {#if mode === "compact"}
        <IconButton label={tr("Expand")} onclick={expand}><Icon paths={MAXIMIZE_2} size={15} /></IconButton>
      {/if}
      <span bind:this={moreAnchor} class="anchor">
        <IconButton label={tr("More actions")} onclick={() => toggleMenu("more", moreAnchor?.querySelector("button") ?? undefined)}>
          <Icon name="more-horizontal" size={15} />
        </IconButton>
      </span>
      {#if mode === "full"}
        <!-- A phone's sheet has no Esc and no scrim: its way out (narrow or coarse pointer), as the list picker's. -->
        <span class="close"><IconButton label={tr("Close")} onclick={close}><Icon name="x" size={15} /></IconButton></span>
      {/if}
    </div>

    {#if ancestors.length > 0}
      <nav class="crumbs" aria-label={tr("Parent tasks")}>
        <ol class="crumb-list">
          {#each ancestors as a, i (a.id)}
            <li class="crumb-item">
              {#if i > 0}<Icon name="chevron-right" size={12} />{/if}
              <button type="button" class="crumb" data-task-title onclick={() => navigate(a.id)}>
                <span class="crumb-text">{plainTitle(a.title).trim() || tr("Untitled task")}</span>
              </button>
            </li>
          {/each}
        </ol>
      </nav>
    {/if}

    {#if showLinkTitle}
      <!-- Clicking non-link text enters edit mode; the native Edit title button covers keyboard and full-link titles. -->
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div id={titleId} class="title-view" data-task-title onclick={onTitleViewClick}>
        <span class="title-text">
          {#each titleSegments as seg, i (i)}{#if seg.kind === "link"}<a
                class="title-link"
                href={seg.href}
                target="_blank"
                rel="noopener noreferrer"
                onclick={(e) => e.stopPropagation()}>{seg.text}<span class="link-ext" aria-hidden="true"><Icon paths={EXTERNAL_LINK} size={14} /></span></a
              >{:else}{seg.text}{/if}{/each}
        </span>
        {#if canEdit}
          <button type="button" class="title-edit" aria-label={tr("Edit title")} title={tr("Edit title")} onclick={startEditTitle}>
            <Icon paths={EDIT_2} size={15} />
          </button>
        {/if}
      </div>
    {:else}
      <textarea
        bind:this={titleEl}
        id={titleId}
        value={draft}
        class="title"
        data-task-title
        rows="1"
        aria-label={tr("Task title")}
        placeholder={note ? tr("Untitled") : undefined}
        readonly={!canEdit}
        spellcheck="true"
        oninput={onTitleInput}
        onkeydown={onTitleKeydown}
        onblur={() => commitTitle()}
      ></textarea>
    {/if}

    {#if occ !== undefined}<p class="occurrence">{tr("Occurrence on {date}", { date: occText })}</p>{/if}

    {#if scheduleOpen && !note}
      {#await loadSchedulePanel() then { default: SchedulePanel }}
        <SchedulePanel {engine} {commands} {notifications} taskId={task.id} {userId} anchor={scheduleChip ?? null} onclose={() => (scheduleOpen = false)} />
      {:catch}
        <!-- The chunk did not load: no panel shows; pressing the chip twice (close, open) retries. -->
      {/await}
    {/if}

    <div class="description" bind:this={descriptionEl}>
      {#if editorModule}
        <editorModule.MarkdownEditor
          bind:this={description}
          doc={task.id}
          markdown={task.descriptionMd}
          placeholder={tr("Add notes…")}
          label={tr("Description")}
          editable={canEdit}
          onupdate={onDescriptionUpdate}
          onblur={onDescriptionBlur}
          {attachments}
          {folds}
        />
      {:else}
        <div class="readonly" class:empty={task.descriptionMd === ""}>{task.descriptionMd || tr("Add notes…")}</div>
      {/if}
    </div>
    {#if tooLong}<p class="error" role="alert">{tr("Description is too long")}</p>{/if}

    <SubtaskList {engine} {commands} parentId={task.id} onnavigate={navigate} zones={mode === "compact" ? zones : undefined} {ondragout} {picked} {onunpick} {isCollapsed} />

    <!-- The footer: the task's properties, its list, goal, tags and priority. -->
    <footer class="foot">
      <button
        bind:this={listChip}
        type="button"
        class="chip"
        aria-label={tr("List: {name}", { name: list ? listTitle(list) : "" })}
        aria-haspopup="dialog"
        aria-expanded={picker?.kind === "list"}
        style:--hue-ink="var(--pop-{hueOf(list?.color ?? '')}-ink)"
        onclick={() => togglePicker("list", listChip)}
      >
        {#if list && !startsWithEmoji(list.name)}<span class="dot" aria-hidden="true"></span>{/if}{list ? listTitle(list) : ""}
      </button>
      <button
        bind:this={goalChip}
        type="button"
        class="chip"
        aria-label={goal ? tr("Goal: {title}", { title: goal.title }) : tr("Goal: None")}
        aria-haspopup="dialog"
        aria-expanded={picker?.kind === "goal"}
        style:--hue-ink={goal ? `var(--pop-${hueOf(goal.color)}-ink)` : undefined}
        onclick={() => togglePicker("goal", goalChip)}
      >
        {#if goal}<span class="dot" aria-hidden="true"></span>{goal.title}{:else}<span class="none">{tr("Goal")}</span>{/if}
      </button>
      <TagField {engine} {commands} taskId={task.id} />
      {#if !note}
        <button
          bind:this={priorityChip}
          type="button"
          class="flag"
          aria-label={PRIORITY_TITLES[priority]}
          title={priority === 0 ? tr("Set priority") : PRIORITY_TITLES[priority]}
          aria-haspopup="menu"
          aria-expanded={menu?.kind === "priority"}
          style:--tone={priority > 0 ? `var(--pop-${PRIORITY_TONES[priority as 1 | 2 | 3]}-ink)` : undefined}
          onclick={() => toggleMenu("priority", priorityChip)}
        >
          <Icon paths={FLAG} size={15} />
        </button>
      {/if}
    </footer>
  </div>

  {#if menu}
    <CommandMenu {commands} anchor={menu.anchor} entries={menuEntries} onclose={() => (menu = undefined)} />
  {/if}
  {#if picker}
    <PickerPopover
      anchor={picker.anchor}
      label={picker.kind === "list" ? tr("Move to list") : tr("Set goal")}
      placeholder={picker.kind === "list" ? tr("Filter lists…") : tr("Filter goals…")}
      emptyText={picker.kind === "list" ? tr("No matching lists") : tr("No matching goals")}
      bind:query={pickerQuery}
      options={pickerOptions}
      onpick={pickOption}
      onclose={() => (picker = undefined)}
    />
  {/if}
{/if}

<style>
  /* `--att-max-h`: an image block's default height cap in the description (M5d A27): 320 px, 560 px full.
     `--pad`: the box's side padding (16 px; full: the dialog's 20 px), which the strip crosses. */
  .editor {
    --att-max-h: 20rem;
    --pad: var(--space-4);
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    box-sizing: border-box;
    width: min(23.75rem, calc(100vw - 1rem));
    padding: var(--pad);
    color: var(--foreground);
  }
  .editor.full {
    --pad: var(--space-5);
    width: 100%;
    padding: 0;
    --att-max-h: 35rem;
  }
  /* The cover strip (spec §4, A17): edge to edge at the top, the photo under a top and a bottom scrim (the
     credit and the lazy controls sit on them) and the theme dim. Reposition's pending point
     (`--cover-px` / `--cover-py`, set by the lazy controls) wins over the stored one. A theme's `--cover-mount: 1`
     sets it inside the padding instead, a print with small corners all round (themes spec; Paper round 2). */
  .strip {
    --strip-out: calc((var(--cover-mount) - 1) * var(--pad));
    --strip-r: calc(var(--cover-mount) * var(--radius-sm));
    flex: none;
    height: 7.5rem;
    margin: var(--strip-out) var(--strip-out) 0;
    border-radius: var(--strip-r);
    background:
      linear-gradient(rgb(0 0 0 / 0.38), transparent 2.75rem),
      linear-gradient(to top, rgb(0 0 0 / 0.5), transparent 2.125rem),
      linear-gradient(rgb(0 0 0 / var(--cover-dim)), rgb(0 0 0 / var(--cover-dim))),
      var(--cover-img) var(--cover-px, var(--cover-x)) var(--cover-py, var(--cover-y)) / cover no-repeat,
      var(--cover-color);
  }
  /* Over the full dialog's 20 px padding (the cover controls in the lazy chunk sit on the same box). */
  /* Edge to edge, its top corners follow the dialog's; mounted, the print's own (the larger of the two). */
  .full .strip {
    --strip-top: max(var(--strip-r), calc(var(--radius-xl) - var(--cover-mount) * var(--pad)));
    height: 12.5rem;
    border-radius: var(--strip-top) var(--strip-top) var(--strip-r) var(--strip-r);
  }
  @media (max-width: 47.9375rem) {
    .full .strip {
      border-radius: var(--strip-r);
    }
  }
  /* Parent breadcrumbs: quiet ghost text aligned with the title, tinted only on hover. */
  .crumbs {
    min-width: 0;
    margin: calc(-1 * var(--space-1)) 0 calc(-1 * var(--space-2));
  }
  .crumb-list {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.125rem;
    margin: 0 0 0 -0.375rem;
    padding: 0;
    list-style: none;
    color: color-mix(in oklch, var(--muted-foreground) 65%, transparent);
    font-size: var(--text-12);
  }
  .crumb-item {
    display: inline-flex;
    align-items: center;
    gap: 0.125rem;
    min-width: 0;
    max-width: 100%;
  }
  .crumb {
    display: inline-flex;
    align-items: center;
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    height: 1.5rem;
    padding: 0 0.375rem;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-12);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .crumb-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .crumb:focus-visible {
    position: relative;
    z-index: 1;
  }
  @media (hover: hover) and (pointer: fine) {
    .crumb:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .crumb {
      height: 2.75rem;
      padding: 0 var(--space-3);
    }
  }
  @media (forced-colors: active) {
    .crumb {
      border-color: ButtonBorder;
    }
  }
  .anchor {
    display: inline-flex;
  }
  /* The bar: checkbox, when, expand and ⋯ at the end. No lines in the box (owner 2026-12-22): the parts are told apart by
     space and by weight. The last button's glyph lines up with the content's right edge. */
  .bar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0 calc(-1 * var(--pad));
    padding: 0 var(--pad);
  }
  .bar > :last-child {
    margin-right: calc(-1 * var(--space-2));
  }
  /* By a class, not `:first-child`: the cover's chunk, loaded by ⋯, puts its unseen mark before the bar. */
  .bar.top {
    margin-top: calc(-1 * var(--pad));
    padding-top: 0.5625rem;
  }
  .close {
    display: none;
  }
  .anchor:has(+ .close) {
    margin-right: calc(-1 * var(--space-2));
  }
  @media (max-width: 47.9375rem), (pointer: coarse) {
    .close {
      display: flex;
    }
    .anchor:has(+ .close) {
      margin-right: 0;
    }
  }
  .chip.when {
    min-width: 0;
    margin-left: calc(-1 * var(--space-1));
    color: color-mix(in oklch, var(--foreground) 84%, transparent);
    font-size: var(--text-13);
  }
  .chip.when :global(svg) {
    color: var(--muted-foreground);
  }
  .when-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The priority: a bare flag, in its tone when set. */
  .flag {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--tone, color-mix(in oklch, var(--muted-foreground) 72%, transparent));
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  @media (hover: hover) and (pointer: fine) {
    .flag:hover {
      background: var(--accent);
      color: var(--tone, var(--accent-foreground));
    }
  }
  @media (pointer: coarse) {
    .flag {
      width: 2.75rem;
      height: 2.75rem;
    }
  }
  /* The fill around the title's text has room (owner 2026-12-21: 4 px read as cramped): 6 px above and below, 10 px at the
     sides, taken back by the margin so the text stays on the column of "Add notes…" and nothing moves. `.title-view`
     (the same title, not edited) keeps the same box, so switching between them moves nothing. */
  .title {
    flex: none;
    min-width: 0;
    box-sizing: border-box;
    margin: -0.25rem -0.625rem;
    padding: 0.375rem 0.625rem;
    border: 0;
    border-radius: var(--radius-md);
    outline: none;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 1.0625rem;
    font-weight: 600;
    letter-spacing: -0.015em;
    line-height: 1.38;
    resize: none;
    overflow: hidden;
    field-sizing: content;
  }
  .title:focus {
    background: color-mix(in oklch, var(--foreground) 4%, transparent);
  }
  .title::placeholder {
    color: var(--muted-foreground);
    opacity: 0.6;
  }
  .title-view {
    display: flex;
    align-items: flex-start;
    gap: var(--space-1);
    min-width: 0;
    margin: -0.25rem -0.625rem;
    padding: 0.375rem 0.625rem;
    border-radius: var(--radius-md);
    font-size: 1.0625rem;
    font-weight: 600;
    letter-spacing: -0.015em;
    line-height: 1.38;
    overflow-wrap: anywhere;
  }
  .full .title,
  .full .title-view {
    font-size: 1.25rem;
    letter-spacing: -0.02em;
  }
  .title-text {
    flex: 1;
    min-width: 0;
  }
  .title-link {
    color: var(--primary);
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 0.15em;
    border-radius: var(--radius-sm);
    cursor: var(--cursor-hand);
  }
  .title-link:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
  .link-ext {
    display: inline-flex;
    vertical-align: -0.1em;
    margin-left: 0.2em;
    opacity: 0.72;
  }
  .title-edit {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .title-edit:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  @media (hover: hover) and (pointer: fine) {
    .title-edit {
      opacity: 0;
    }
    .title-view:hover .title-edit,
    .title-view:focus-within .title-edit {
      opacity: 1;
    }
    .title-edit:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .title-edit {
      width: 2.75rem;
      height: 2.75rem;
    }
  }
  /* The footer: docked at the bottom, the property chips. */
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    margin: 0 calc(-1 * var(--pad)) calc(-1 * var(--pad));
    padding: 0.5rem calc(var(--pad) - var(--space-2)) 0.5rem calc(var(--pad) - var(--space-2) - 1px);
  }
  .bar :global(.icon-btn:not(:hover)),
  .foot :global(.icon-btn:not(:hover)) {
    opacity: 0.72;
  }
  .foot > .chip {
    color: color-mix(in oklch, var(--foreground) 85%, transparent);
    font-size: var(--text-12);
    font-weight: 500;
  }
  .grow {
    flex: 1;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    box-sizing: border-box;
    height: 1.75rem;
    padding: 0 var(--space-2);
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  @media (hover: hover) and (pointer: fine) {
    .chip:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .chip {
      height: 2.75rem;
    }
  }
  .chip .repeat {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    white-space: pre;
  }
  .occurrence {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .chip .dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: var(--radius-full);
    background: var(--hue-ink);
  }
  .chip .none {
    color: var(--muted-foreground);
  }
  .description {
    min-height: 1.5rem;
    color: color-mix(in oklch, var(--foreground) 85%, transparent);
  }
  .description:focus-within {
    color: var(--foreground);
  }
  /* Compact: the description scrolls past 240 px (spec §6.3); full is unbounded. A scroll box clips at its
     padding edge, and a selected attachment's outline reaches 4 px past the block: the padding gives it room
     (at the sides the editor's whole side padding, so the scrollbar sits at the popover's edge, clear of an
     image's right handle), the equal negative margin keeps the text and the layout where they were. */
  .editor:not(.full) .description {
    max-height: 15rem;
    overflow-y: auto;
    scrollbar-width: none;
    padding: 0.375rem var(--space-4);
    margin: -0.375rem calc(-1 * var(--space-4));
  }
  .editor:not(.full) .description::-webkit-scrollbar {
    display: none;
  }
  /* The size of the editor's own text (`MarkdownEditor`): the popover stands by its height, and would jump when it comes. */
  .readonly {
    min-height: 1.5rem;
    font-size: var(--body-size, var(--text-14));
    line-height: 1.55;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .readonly.empty {
    color: var(--muted-foreground);
  }
  .error {
    margin: 0;
    color: var(--pop-red-ink);
    font-size: var(--text-13);
  }
  /* On a phone the full editor is a screen (owner 2026-12-23): its text a phone's size, its properties at the screen's foot,
     under the thumb, whatever the task holds; they stay there over a long one. The numbers under them are the dialog's
     padding (`--pad`), which the foot crosses. */
  @media (max-width: 47.9375rem) {
    .editor.full {
      /* The notes' and the subtasks' text (`MarkdownEditor`, `SubtaskList`), as "Add subtask" already is. */
      --body-size: var(--text-16);
      min-height: calc(100dvh - 2 * var(--pad));
      gap: var(--space-4);
    }
    .full .title,
    .full .title-view {
      font-size: 1.375rem;
      line-height: 1.3;
    }
    /* ⋯ and × are the way out: a phone's icons, in full ink. */
    .full .bar :global(.icon-btn) {
      opacity: 1;
    }
    .full .bar :global(.icon-btn svg) {
      width: 1.375rem;
      height: 1.375rem;
    }
    .full .chip.when :global(svg) {
      width: 1.125rem;
      height: 1.125rem;
    }
    .full .foot {
      position: sticky;
      bottom: calc(-1 * var(--pad));
      z-index: 1;
      margin-top: auto;
      padding-block: 0.375rem max(0.375rem, env(safe-area-inset-bottom, 0px));
      border-top: 1px solid color-mix(in oklch, var(--border) 70%, transparent);
      background: var(--card);
    }
    .full .foot > .chip {
      font-size: var(--text-14);
    }
    .full .foot :global(svg) {
      width: 1.125rem;
      height: 1.125rem;
    }
    /* The priority ends the row, apart from where the task belongs. */
    .full .flag {
      margin-inline-start: auto;
    }
  }
</style>
