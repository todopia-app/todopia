<script lang="ts">
  import type { Placement } from "@floating-ui/dom";
  import { tick, untrack } from "svelte";
  import { t as tr } from "../lib/core/i18n";
  import type { Commands, Notice, UiPorts } from "../lib/commands";
  import { plainTitle } from "../lib/core/title-links";
  import type { Attachments } from "../lib/model/attachments.svelte";
  import type { DragItem } from "../lib/model/drop";
  import type { HeadingFolds } from "../lib/model/heading-folds";
  import type { Notifications } from "../lib/model/notifications.svelte";
  import { isOccurrence } from "../lib/model/repeat";
  import type { SyncEngine } from "../lib/sync";
  import { Dialog, Popover } from "../lib/ui";
  import { loadCoverPicker } from "./cover-picker-chunk";
  import type { DropZones } from "../lib/widgets";
  import { loadEditor } from "./editor-chunk";
  import type { EditorPort, EditorTarget } from "./editor-port.svelte";
  import { loadedTaskEditor, loadTaskEditor } from "./task-editor-chunk";

  // The task editor's host (spec M2c §6.2, §6.5), like `ListPickerHost`: renders the open editor
  // (`editor.current`) compact in a `Popover` beside the task's row (`[data-task-id]`: a sidebar
  // row, or a calendar card or bar; on the side its `data-popover-placement` asks for, else away
  // from the sidebar) or full in a header-less `Dialog size="lg" sheet` named by the editor's title.
  // Compact falls back to full when the task has no rendered row to sit at (another grouping, a
  // collapsed parent, a windowed-out or hidden row) and on a narrow screen; a navigation from inside
  // (breadcrumb, subtask) keeps the compact anchor. The description is flushed before every change
  // (the port does it for re-targets, mode changes and closes from commands; this host in its own
  // `onclose` and at unmount); the editor closes when its task is no longer live. The editor is a
  // lazy chunk (M5b R1), preloaded when the page is idle: an open before it has loaded shows
  // "Loading…" in the popover or dialog until it arrives, an open after it renders in the same
  // flush; a failed load shows a message and the next open retries. M5b R14: an editor opened from an
  // occurrence's card (`target.occurrence`) sits at that card (`[data-task-id][data-occurrence]`, else
  // the task's row as above), moves to another occurrence's card when re-targeted there, and passes
  // the occurrence to the editor (which shows it only when it is an upcoming one); an occurrence that
  // stops being one is dropped (the editor shows the series, where it sits). Task cover A16: the port's
  // picker request token reaches the editor until it takes it (`oncover`), so a remount (`⤢`) does not
  // open the picker again (nor focus a new subtask's row, below); the editor loads the picker's chunk through `loadCoverPicker`. M5d A28:
  // the attachments port of the description (below) is built here from `ctx.attachments`, the engine
  // and the open editor's task.
  let {
    engine,
    commands,
    notifications,
    attachments,
    notify,
    editor,
    narrow,
    userId,
    zones,
    folds,
    isCollapsed,
    picked,
    onunpick,
  }: {
    engine: SyncEngine;
    commands: Commands;
    notifications: Notifications;
    /** `ctx.attachments` (M5d §6.3). */
    attachments: Attachments;
    /** The app's notice port (`ui.notify`). */
    notify: (n: Notice) => void;
    editor: EditorPort;
    narrow: boolean;
    userId: string | undefined;
    /** The app's drop zones: a subtask dragged out of the compact editor drops on the calendar or the sidebar. */
    zones: DropZones<DragItem>;
    /** This device's folded headings of descriptions (`app/heading-folds.ts`). */
    folds: HeadingFolds;
    /** The device's collapsed keys (`ctx.view`): the editor reads its folded subtask lists. */
    isCollapsed: (key: string) => boolean;
    /** The editor's selected subtasks (the selection's `editor` items) and how to drop them. */
    picked?: ReadonlySet<string>;
    onunpick?: () => void;
  } = $props();

  /** A subtask drag from the compact editor is over a drop zone: the popover turns see-through. */
  let faded = $state(false);

  const titleId = $props.id();

  const target = $derived(editor.current);
  const task = $derived.by(() => {
    const t = target ? engine.tasks.get(target.id) : undefined;
    return t && !t.deletedAt ? t : undefined;
  });
  const label = $derived.by(() => {
    const clean = task ? plainTitle(task.title) : "";
    return clean.trim() !== "" ? clean : tr("Untitled task");
  });
  /** The open task's schedule as one comparable value (a change moves its calendar card or bar). */
  const scheduleKey = $derived(
    task &&
      [task.scheduleKind, task.startAt?.seconds, task.startAt?.nanos, task.endAt?.seconds, task.endAt?.nanos, task.startDate, task.endDate].join("|"),
  );

  let instance = $state<{ flush(): void; pick(kind: "file" | "voice"): void }>();
  /** The last picker request an editor took. */
  let coverTaken = $state<number>();
  let fetched = $state<ReturnType<typeof loadedTaskEditor>>();
  let failed = $state(false);
  // The module is not reactive state (`loadedTaskEditor()` is a plain read), so it is read when an
  // editor opens: `$derived` re-reads it then, which covers the preload finishing between two opens.
  const wanted = $derived(target !== null && task !== undefined);
  const chunk = $derived(wanted ? (fetched ?? loadedTaskEditor()) : undefined);
  $effect(() => {
    if (!wanted) {
      failed = false;
      return;
    }
    if (chunk) return;
    failed = false; // a load that failed while the editor was closed must not show at the next open
    loadTaskEditor().then(
      (m) => (fetched = m),
      () => (failed = true),
    );
  });
  let anchor = $state.raw<HTMLElement | null>(null);
  /** P19: the compact popover is held at its last rect without an anchor (below). */
  let held = $state(false);
  /** The anchor the held popover was dropped from: it keeps that anchor's side (`placement`). */
  let heldFrom = $state.raw<HTMLElement | null>(null);
  // Plain: the task the anchor was chosen for and its occurrence, the target of a navigation from
  // inside, the last task shown and its occurrence (focus goes back to its row after the close), the
  // last pressed element (the row of a Tag-mode task with two rows that was clicked, where a click
  // does not focus, e.g. Safari).
  let anchoredFor: string | undefined;
  let anchoredOcc: string | undefined;
  let navigatingTo: string | undefined;
  let shownId: string | undefined;
  let shownOcc: string | undefined;
  let lastPress: Element | null = null;
  // The open task's schedule when the anchor was chosen (P19, below).
  let anchoredKey: string | undefined;

  // A task's row anywhere but the editor's own subtask rows (`data-surface="editor"`, owner 2026-12-11): the popover
  // never anchors to itself, and a close never returns focus into the editor going away.
  const rowSelector = (id: string) => `[data-task-id="${CSS.escape(id)}"]:not([data-surface="editor"] *)`;

  /**
   * The task's row: the one holding focus, else the one pressed last, else the first; with an
   * occurrence, that occurrence's calendar card or bar first.
   */
  function rowOf(id: string, occurrence?: string): HTMLElement | null {
    const find = (sel: string) => {
      const near = (el: Element | null) => el?.closest<HTMLElement>(sel) ?? null;
      return near(document.activeElement) ?? near(lastPress) ?? document.querySelector<HTMLElement>(sel);
    };
    const sel = rowSelector(id);
    return (occurrence === undefined ? null : find(`${sel}[data-occurrence="${CSS.escape(occurrence)}"]`)) ?? find(sel);
  }

  /** A row the popover can sit at: in the document and laid out (not `display: none`, not zero size). */
  function usable(el: HTMLElement | null): el is HTMLElement {
    if (!el?.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  // The open editor follows its target: a compact one gets the row it sits at, or turns full.
  $effect.pre(() => {
    const t = target;
    const isNarrow = narrow;
    untrack(() => {
      // Another task, or another occurrence's card of it (a drop to the series keeps the anchor).
      const moved = anchoredFor !== t?.id || (t?.occurrence !== undefined && t.occurrence !== anchoredOcc);
      if (!t || t.mode === "full" || moved) held = false;
      if (!t) {
        anchor = null;
        anchoredFor = navigatingTo = undefined;
        return;
      }
      shownId = t.id;
      shownOcc = t.occurrence;
      if (t.mode === "full") {
        anchor = null;
        anchoredFor = undefined;
        return;
      }
      // Mode changes go through the port only, so the mounted editor is flushed before the
      // remount (for one microtask a compact popover shows on a narrow screen).
      if (isNarrow) {
        editor.port.openEditor({ id: t.id, mode: "full" });
        return;
      }
      if (!moved) {
        anchoredOcc = t.occurrence;
        return;
      }
      const keep = navigatingTo === t.id && anchor !== null;
      navigatingTo = undefined;
      anchoredFor = t.id;
      anchoredOcc = t.occurrence;
      anchoredKey = scheduleKey;
      if (keep) return;
      const row = rowOf(t.id, t.occurrence);
      if (usable(row)) {
        anchor = row;
      } else {
        anchor = null;
        editor.port.openEditor({ id: t.id, mode: "full" });
      }
    });
  });

  // P19 (spec M3a §6.3): the open task's own calendar card or bar moves when its schedule changes
  // (in the panel, or by a delta): its element moves within its day, or is re-rendered on another
  // day. The popover stays where it is: the anchor is dropped and `Popover` keeps the last rect (the
  // M2c mechanism for an unmounted anchor), so it does not move under the user's hands. Only a
  // calendar anchor (`[data-task-item]`): a sidebar row does not move with the schedule. The next
  // click on one of the task's elements (the next `task.open`) anchors it there again.
  $effect.pre(() => {
    const key = scheduleKey;
    untrack(() => {
      if (key === anchoredKey || !anchor || anchoredFor !== target?.id) return;
      anchoredKey = key;
      if (!anchor.closest("[data-task-item]")) return;
      heldFrom = anchor;
      anchor = null;
      held = true;
    });
  });

  /** A click on the open task's element while the popover is held in place anchors it there again. */
  function onclickcapture(e: MouseEvent) {
    const t = target;
    if (!t || !held || anchoredFor !== t.id || !(e.target instanceof Element)) return;
    const row = e.target.closest<HTMLElement>(rowSelector(t.id));
    if (usable(row)) {
      anchor = row;
      held = false;
      anchoredKey = scheduleKey;
    }
  }

  // The open task was trashed (here or by a delta): the editor closes, with no notice. Its flush
  // writes nothing (`task.setDescription` is unavailable for a trashed task, Review Focus 3).
  $effect(() => {
    if (target && !task) untrack(() => editor.port.closeEditor());
  });

  // A new note left with nothing in it goes away with the editor (ADR 0102): asked once the editor below has saved what it
  // held. Without access nothing is taken away, and nobody is asked to pay for it.
  let openId: string | undefined;
  $effect(() => {
    const left = openId;
    openId = target?.id;
    if (left === undefined || left === openId) return;
    void tick().then(() => {
      if (commands.canEdit && commands.available("note.discard", { id: left })) commands.run("note.discard", { id: left });
    });
  });

  // M5b R14, A21: its occurrence stopped being one (completed, skipped or detached, here or by a
  // delta; the rule changed): the editor shows the series. Through the port, unless a newer open is
  // already on its way.
  $effect(() => {
    const t = target;
    if (t?.occurrence === undefined || !task || isOccurrence(task, t.occurrence)) return;
    untrack(() => {
      const w = editor.port.editor();
      if (w?.id === t.id && w.occurrence === t.occurrence) editor.port.openEditor({ id: t.id, mode: w.mode, focus: false });
    });
  });

  $effect(() => {
    const i = instance;
    if (i) return editor.register(i);
  });

  // A new-subtask request (the port's token) goes to the editor once it is there, each one once. In a microtask
  // after the editor's own effects: past an untitled task's title and the dialog's first control, which take focus.
  let subtaskTaken: number | undefined;
  /** The editor's "Add subtask" field while it holds the focus a request gave it. */
  let newRow: HTMLInputElement | null = null;
  $effect(() => {
    const request = target?.subtask;
    if (!instance || request === undefined || request === subtaskTaken) return;
    subtaskTaken = request;
    queueMicrotask(() => {
      const field = document.querySelector<HTMLInputElement>("[data-add-subtask]");
      field?.focus();
      newRow = field;
      field?.addEventListener("blur", () => (newRow = null), { once: true });
    });
  });

  /** `Esc` on that field empty leaves it, as the sidebar's draft, for the popover or dialog, which takes the next one. */
  function onkeydowncapture(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.isComposing || !newRow || e.target !== newRow || newRow.value !== "") return;
    e.preventDefault();
    e.stopPropagation();
    newRow.closest<HTMLElement>('[role="dialog"]')?.focus();
  }

  // Unmount (sign-out, the settings route): save, then close (`$effect.pre`: torn down before the
  // editor below it, while its description field still answers).
  $effect.pre(() => () => {
    untrack(() => instance)?.flush();
    editor.port.closeEditor();
  });

  /** The host's own close (outside press, `Esc` on the popover or the dialog itself). */
  function close() {
    instance?.flush();
    commands.run("task.closeEditor");
  }

  /** A breadcrumb or a subtask: the same editor, re-targeted (compact keeps its anchor). */
  function navigate(id: string) {
    navigatingTo = id;
    if (commands.run("task.open", { id, mode: target?.mode ?? "compact" }) !== "ran") navigatingTo = undefined;
  }

  // A press on a task row, or anywhere on a calendar card or bar (`data-task-item`: its checkbox is
  // beside the button that carries `data-task-id`), re-targets the editor rather than closing it.
  const isTaskRow = (t: Element) => t.closest("[data-task-id], [data-task-item]") !== null;

  // R7: the anchor says which side it prefers (a calendar card: `right-start`); the sidebar's rows
  // say nothing and get the side away from the sidebar. `flip` handles the edges either way.
  const PLACEMENTS: readonly string[] = ["left-start", "right-start", "bottom-start", "top-start"];
  const placement = $derived.by((): Placement => {
    // A held popover keeps the side its card asked for: falling back to the default would move it to
    // the other side of the card's last rect (the card's `right-start` → `left-start`).
    const want = (anchor ?? (held ? heldFrom : null))?.dataset.popoverPlacement;
    return want !== undefined && PLACEMENTS.includes(want) ? (want as Placement) : "left-start";
  });

  /**
   * Focus goes back, after the close, to the shown task's row title (the anchor when it is that
   * task's row; a navigation may have moved on from it), else to the anchor row's, if still there.
   */
  function returnFocus(): HTMLElement | null {
    const at = anchor?.isConnected ? anchor : null;
    const own = shownId === undefined ? null : at?.matches(rowSelector(shownId)) ? at : rowOf(shownId, shownOcc);
    return (own ?? at)?.querySelector<HTMLElement>("[data-drag-handle]") ?? null;
  }

  /** The image block selected in the description (`ui.selectedImage`, `attachment.setSize`). */
  let image: ReturnType<UiPorts["selectedImage"]> = null;
  export const selectedImage = () => (target ? image : null);

  /** The attachment block selected in the description (`ui.selectedAttachment`, `attachment.open` / `.download`). */
  let attachment: ReturnType<UiPorts["selectedAttachment"]> = null;
  export const selectedAttachment = () => (target ? attachment : null);
  /** `ui.attach`: the open editor's picker or recorder (a no-op until the editor has mounted). */
  export const attach = (kind: "file" | "voice") => instance?.pick(kind);

  /** Built once the lazy `task-editor` chunk has loaded (`widgets/attachments-port.svelte.ts`). */
  const port = $derived(
    chunk?.createAttachmentsPort({
      engine,
      commands,
      attachments,
      notify,
      task: () => target?.id,
      selectImage: (i) => void (image = i),
      selectAttachment: (a) => void (attachment = a),
    }),
  );

  /**
   * `app`'s focus port for `{kind: "taskTitle", id}` (⋯ → Rename) while the editor is open on that
   * task: its title, not the sidebar row's inline input. False when it is not open on `id`.
   */
  /** Whether the compact popover hangs on a calendar item (a goal page hides the calendar: `Shell` closes it then, R12). */
  export const inCalendar = () => !!(anchor ?? heldFrom)?.closest('[data-surface="calendar"]');

  export function focusTitle(id: string): boolean {
    if (target?.id !== id || !task || !instance) return false;
    const el = document.getElementById(titleId);
    if (!el) return false;
    el.focus();
    return true;
  }
</script>

<svelte:window onpointerdowncapture={(e) => (lastPress = e.target instanceof Element ? e.target : null)} {onclickcapture} {onkeydowncapture} />

{#snippet body(t: EditorTarget)}
  {#if chunk && port}
    <chunk.TaskEditor
      bind:this={instance}
      {engine}
      {commands}
      {notifications}
      id={t.id}
      mode={t.mode}
      session={t.session}
      occurrence={t.occurrence}
      takeFocus={t.focus}
      {userId}
      {titleId}
      {loadEditor}
      {loadCoverPicker}
      attachments={port}
      {folds}
      {isCollapsed}
      coverRequest={t.cover === coverTaken ? undefined : t.cover}
      oncover={() => (coverTaken = t.cover)}
      onnavigate={navigate}
      {zones}
      ondragout={(out: boolean) => (faded = out)}
      {picked}
      {onunpick}
    />
  {:else if failed}
    <p class="note" class:full={t.mode === "full"} role="alert">{tr("The editor could not load.")}</p>
  {:else}
    <!-- Names the full dialog until the editor brings its own title (`labelledby`). -->
    <p class="note" class:full={t.mode === "full"} role="status" id={titleId}>{tr("Loading…")}</p>
  {/if}
{/snippet}

{#if target && task}
  {#if target.mode === "compact" && (anchor || held)}
    <Popover {anchor} open {label} {placement} onclose={close} isInside={isTaskRow} {returnFocus} {faded}>
      {@render body(target)}
    </Popover>
  {:else}
    <Dialog labelledby={titleId} size="lg" sheet dataAttrs={{ "data-task-editor": "" }} onclose={close}>
      {@render body(target)}
    </Dialog>
  {/if}
{/if}

<style>
  /* The editor's frame until its chunk arrives: the compact editor's width, the full dialog's body. */
  .note {
    box-sizing: border-box;
    width: min(23.75rem, calc(100vw - 1rem));
    margin: 0;
    padding: var(--space-3);
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .note.full {
    width: 100%;
  }
</style>
