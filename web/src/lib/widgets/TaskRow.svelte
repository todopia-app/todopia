<script lang="ts" module>
  import type { Subject } from "../commands";
  import { plainTitle } from "../core/title-links";
  import { coverStyle, ownCover } from "../model/cover";
  import { seriesOf } from "../model/repeat";
  import { isClosed, isNote, isWontDo } from "../model/task";
  import type { Task } from "../sync";

  const DIVIDER = { divider: true } as const;
  const PRIORITIES = [3, 2, 1, 0] as const;

  /** The priorities of a task or a set as one line of flags; `current` marks one of them (a set's members differ). */
  const priorityLine = (args: object, current?: number) =>
    PRIORITIES.map((priority) => ({
      id: "task.setPriority" as const,
      args: { ...args, priority },
      inline: "Priority",
      ...(current === undefined ? {} : { checked: current === priority }),
    }));

  /** The quick bar, the first line of a task's or a set's menu: tiles with short words, whatever the commands' titles are for `args`. */
  const quickBar = (args: object, state: { complete: boolean; reopens: boolean; wontDo: boolean }) => {
    const tile = { args, inline: "Quick actions" };
    return [
      ...(state.complete ? [{ ...tile, id: "task.toggleDone" as const, short: state.reopens ? "Reopen" : "Complete", reopens: state.reopens }] : []),
      { ...tile, id: "task.toggleWontDo" as const, short: state.wontDo ? "Reopen" : "Won't do", reopens: state.wontDo },
      { ...tile, id: "task.duplicate" as const, short: "Duplicate" },
    ];
  };

  /**
   * The task's command menu, shared by the row (right-click, `⋯`), the calendar's card and the task editor's `⋯`, top
   * to bottom: the quick bar (its state, Duplicate), the priority, its edits, where it goes, Delete alone last (context
   * menus 2026-12-20). The menu drops what is unavailable with the hairline of a group left empty: a done task takes no
   * subtask. A note has no state and no priority (notes spec §5.1, §5.3), so no bar either: Duplicate is one of its edits.
   * A series offers Skip (its current occurrence, spec §5.2 / A19). With an `occurrence` (the editor opened from an
   * upcoming occurrence's card, M5b A38) Complete, Won't do, Skip, Duplicate and Delete act on that occurrence and the
   * menu gains Edit separately; the rest is the series'. On a won't-do task Complete and Won't do would both read
   * "Reopen", so its menu keeps only Won't do's.
   */
  export function taskMenuEntries(task: Task, occurrence?: string) {
    const id = { id: task.id };
    const at = occurrence === undefined ? id : { ...id, occurrence };
    const note = isNote(task);
    const wontDo = isWontDo(task);
    return [
      ...(note ? [] : [...quickBar(at, { complete: !(wontDo && occurrence === undefined), reopens: isClosed(task), wontDo }), DIVIDER, ...priorityLine(id, task.priority), DIVIDER]),
      { id: "task.newSubtask" as const, args: id },
      { id: "task.startRename" as const, args: id },
      ...(note ? [{ id: "task.duplicate" as const, args: at }] : []),
      { id: "task.pickCover" as const, args: id },
      { id: "task.useListCover" as const, args: id },
      { id: "task.removeCover" as const, args: id },
      ...(seriesOf(task) === undefined ? [] : [{ id: "task.skipOccurrence" as const, args: at }]),
      ...(occurrence === undefined ? [] : [{ id: "task.detachOccurrence" as const, args: at }]),
      DIVIDER,
      { id: "task.pickList" as const, args: id },
      { id: "task.toggleBacklog" as const, args: id },
      { id: note ? ("task.toTask" as const) : ("task.toNote" as const), args: id },
      DIVIDER,
      { id: "task.delete" as const, args: at },
    ];
  }

  /**
   * The menu of a row in the selection's multi-set (ADR 0023, multi-selection spec §8): the set forms of the task menu's
   * commands over `items` (each as its `Subject`), in its order; the four priorities show no checked state (the members'
   * priorities differ). The commands title them for the set ("Complete 3 tasks") and drop the unavailable ones: Convert to
   * note / task each skip the members they do not act on (notes spec §5.1), so a selection of tasks shows only the first,
   * of notes only the second. `closed` (`model/task` `closedSet`): a set whose every task is won't do leaves out Complete
   * (both it and Won't do would read "Reopen N tasks"; `x` still reopens such a set).
   */
  export function setMenuEntries(items: readonly Subject[], closed?: "wont_do" | "closed") {
    const set = { items: items.map((i) => (i.occurrence === undefined ? { id: i.id } : { id: i.id, occurrence: i.occurrence })) };
    const wontDo = closed === "wont_do";
    return [
      ...quickBar(set, { complete: !wontDo, reopens: closed !== undefined, wontDo }),
      DIVIDER,
      ...priorityLine(set),
      DIVIDER,
      { id: "task.pickList" as const, args: set },
      { id: "task.toggleBacklog" as const, args: set },
      { id: "task.toNote" as const, args: set },
      { id: "task.toTask" as const, args: set },
      DIVIDER,
      { id: "task.delete" as const, args: set },
    ];
  }

  /**
   * `text` cut at `ranges` (sorted, not overlapping; clamped to the text) into plain and marked
   * pieces: a result's title (`marks`) and its snippet (M4b spec §7.4).
   */
  export function markSegments(text: string, ranges: ReadonlyArray<readonly [number, number]>): { text: string; mark: boolean }[] {
    const out: { text: string; mark: boolean }[] = [];
    let at = 0;
    for (const [a, b] of ranges) {
      const from = Math.max(a, at);
      const to = Math.min(b, text.length);
      if (to <= from) continue;
      if (from > at) out.push({ text: text.slice(at, from), mark: false });
      out.push({ text: text.slice(from, to), mark: true });
      at = to;
    }
    if (at < text.length) out.push({ text: text.slice(at), mark: false });
    return out;
  }
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import { matchesShortcut, selecting, type Commands, type EditorMode } from "../commands";
  import { celebrating, Checkbox, Icon, IconButton, NoteMark, ProgressRing } from "../ui";
  import CommandMenu from "./CommandMenu.svelte";
  import { taskIndent, taskInset } from "./tree-indent";

  // One task in a list (spec M1c §4.2, M2b §5.2, M2c §6.2/§6.6). A note (notes spec §5.2) shows `NoteMark` in the
  // checkbox's place (nothing to press: its done / priority commands are unavailable). Every action goes through
  // `commands`; the row only holds the transient UI state (inline editing, the open context menu).
  // `depth` indents it like a `ListRow` of that depth (1 = no indent). The title opens the task
  // editor through `onopen` (click: compact, double-click on the row: full); renaming is only
  // `task.startRename` / the exported `startEditing()`. `hasChildren` adds a
  // chevron before the checkbox (in the indent, so checkboxes stay aligned) that collapses the
  // branch (`sidebar.toggleCollapsed {key: task.id}`). A search result (M4b spec §7.4) passes
  // `marks` (title ranges, shown as `<mark>`) and `meta`, a second line: the row is then two lines
  // tall (48 px, 56 px on a coarse pointer). A covered task's row (task cover spec §4, A3) is `.cover`:
  // its photo is the row's `::before`, a box at the row's right end (not on a result's two-line row:
  // the palette and the results are lists for finding, A30). `group` (ADR 0023): the selection's
  // multi-set when this row is one of its members; its menu then acts on the set (`setMenuEntries`). A
  // title click or double-click with ⌘ / Ctrl or Shift opens nothing: the press was the selection's.
  let {
    task,
    commands,
    depth = 1,
    hasChildren = false,
    collapsed = false,
    marks,
    meta,
    group,
    groupClosed,
    subtasks,
    onopen,
  }: {
    task: Task;
    commands: Commands;
    depth?: number;
    hasChildren?: boolean;
    collapsed?: boolean;
    marks?: ReadonlyArray<readonly [number, number]>;
    meta?: Snippet;
    group?: readonly Subject[];
    /** How the multi-set is closed (`model/task` `closedSet`), for its menu. */
    groupClosed?: "wont_do" | "closed";
    /** Its subtasks' progress (UX polish 2, the owner's Celebrations): a ring at the row's end; none without. */
    subtasks?: { done: number; total: number };
    onopen: (mode: EditorMode) => void;
  } = $props();

  // A closed row (done or won't do) is muted and checked; a won't-do one shows the ✕ and reopens (Won't do 2026-11-22).
  const done = $derived(isClosed(task));
  const wontDo = $derived(isWontDo(task));
  // "+ Add subtask" among the hover actions (add-subtask spec 2026-11-20): not on a search result (`meta`),
  // nor where the command is unavailable (a done task, the depth limit).
  const canAddSubtask = $derived(meta === undefined && commands.available("task.newSubtask", { id: task.id }));
  // A title can be empty (another client; the server allows it): the controls still need a name.
  const displayTitle = $derived(plainTitle(task.title));
  const name = $derived(displayTitle.trim() === "" ? "Untitled task" : displayTitle);
  // A series shows the repeat icon after its title (M5b A13: a row is the series; A11: a done or
  // trashed task that kept its rule is none).
  const repeats = $derived(seriesOf(task) !== undefined);
  // A paperclip after it when the description holds an attachment reference (M5d A38; every
  // occurrence counts, code included: the same scan the server's reference diff makes). Memoised by
  // the task's description; one `includes`, no parse.
  const attached = $derived(task.descriptionMd.includes("](att:"));
  const label = $derived(`${name}${repeats ? ", repeats" : ""}${attached ? ", has attachments" : ""}`);
  const cover = $derived(meta === undefined ? ownCover(task) : undefined);
  // The priority shows as the checkbox's border: High red, Medium amber, Low blue, None unchanged.
  const TONES = { 3: "red", 2: "amber", 1: "blue" } as const;
  const tone = $derived(TONES[task.priority as 1 | 2 | 3]);
  let editing = $state(false);
  let draft = $state("");
  let menu = $state<{ at?: { x: number; y: number }; anchor?: HTMLElement } | undefined>();
  let row = $state<HTMLDivElement>();
  let titleButton = $state<HTMLButtonElement>();
  let moreAnchor = $state<HTMLSpanElement>();

  /** Switches the title to an input (`task.startRename`, a click on the title). */
  export function startEditing() {
    if (editing) return;
    draft = task.title;
    editing = true;
  }

  /** Focuses the title button (a no-op while the title is being edited). */
  export function focusTitle() {
    titleButton?.focus();
  }

  function focusInput(input: HTMLInputElement) {
    input.focus();
    input.select();
  }

  // `Enter` and blur commit; `Esc` cancels. The flag is cleared first, so the blur that follows
  // removing the input is not a second commit. An emptied title (or an unchanged one) is not a
  // rename: `task.rename` is unavailable then and the title reverts.
  function finish(commit: boolean) {
    if (!editing) return;
    editing = false;
    if (commit) commands.run("task.rename", { id: task.id, title: draft });
  }

  function onInputKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    // `⌘D` (duplicate tasks spec §5.4): the typed title is committed first and the key goes on to the
    // keymap, so the copy carries the new title (and the rename lands on the original, not after it).
    if (commands.bindings("task.duplicate").some((b) => matchesShortcut(e, b.shortcut))) finish(true);
    else if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
      queueMicrotask(() => titleButton?.focus());
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish(false);
      queueMicrotask(() => titleButton?.focus());
    }
  }

  function onContextmenu(e: MouseEvent) {
    if (editing) return; // the browser's menu (copy/paste) belongs to the input
    e.preventDefault();
    menu = { at: { x: e.clientX, y: e.clientY } };
  }

  // `Shift+F10` / the context-menu key: the menu opens under the row; focus returns to the
  // control that had it.
  function onKeydown(e: KeyboardEvent) {
    if (editing || e.isComposing) return;
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      const r = row?.getBoundingClientRect();
      if (r) menu = { at: { x: r.left, y: r.bottom + 4 } };
    }
  }

  // The `⋯` button (coarse pointers) toggles the menu under itself (the menu's outside-press handler skips the anchor).
  function toggleMore() {
    menu = menu ? undefined : { anchor: moreAnchor?.querySelector("button") ?? undefined };
  }

  // Read when the menu renders: a right-click outside the set has collapsed the selection to this row by then (`group` gone).
  const entries = $derived(group !== undefined && group.length > 1 ? setMenuEntries(group, groupClosed) : taskMenuEntries(task));

  function onTitleClick(e: MouseEvent) {
    if (selecting(e)) return;
    onopen("compact");
  }

  // The first click of a double-click already opened the editor compact; the second expands it.
  // A double-click on the checkbox, the chevron, the input or an action button is not "open", nor one
  // with a selection modifier (two ⌘-clicks are two toggles).
  function onDblclick(e: MouseEvent) {
    if (editing || selecting(e)) return;
    if (e.target instanceof Element && e.target.closest("label, input, .chevron, .actions")) return;
    onopen("full");
  }
</script>

<div
  bind:this={row}
  class="row"
  class:two={meta !== undefined}
  class:done
  class:wont-do={wontDo}
  class:cover={cover !== undefined}
  class:editing
  role="presentation"
  style:--indent={taskIndent(depth)}
  style:--inset={taskInset(depth, hasChildren)}
  data-drag-face
  style={coverStyle(cover)}
  oncontextmenu={onContextmenu}
  onkeydown={onKeydown}
  ondblclick={onDblclick}
>
  {#if hasChildren}
    <button
      type="button"
      class="chevron"
      aria-expanded={!collapsed}
      aria-label={collapsed ? `Expand ${name}` : `Collapse ${name}`}
      onclick={() => commands.run("sidebar.toggleCollapsed", { key: task.id })}
    >
      <Icon name={collapsed ? "chevron-right" : "chevron-down"} size={14} />
    </button>
  {/if}
  {#if isNote(task)}
    <NoteMark />
  {:else}
    <Checkbox
      checked={done}
      mark={wontDo ? "cross" : "check"}
      flash={celebrating(task.id) && !done}
      {tone}
      label={wontDo ? `Reopen ${name}` : done ? `Mark ${name} as not done` : `Complete ${name}`}
      onchange={() => commands.run("task.toggleDone", { id: task.id })}
    />
  {/if}
  <span class="body">
    {#if editing}
      <input
        class="edit"
        data-task-title
        aria-label="Task title"
        bind:value={draft}
        use:focusInput
        onkeydown={onInputKeydown}
        onblur={() => finish(true)}
      />
    {:else if meta}
      <span class="lines">
        {@render title()}
        <span class="meta">{@render meta()}</span>
      </span>
    {:else}
      {@render title()}
    {/if}
    <span class="actions">
      <span bind:this={moreAnchor} class="more">
        <IconButton label={`More actions for ${name}`} onclick={toggleMore}>
          <Icon name="more-horizontal" size={14} />
        </IconButton>
      </span>
      {#if canAddSubtask}
        <IconButton label={`Add subtask to ${name}`} onclick={() => commands.run("task.newSubtask", { id: task.id })}>
          <Icon name="plus" size={14} />
        </IconButton>
      {/if}
      <IconButton label={`Delete ${name}`} onclick={() => commands.run("task.delete", { id: task.id })}>
        <Icon name="trash-2" size={14} />
      </IconButton>
    </span>
  </span>
  {#if repeats && !editing}<span class="repeat" aria-hidden="true"><Icon name="repeat" size={14} /></span>{/if}
  {#if attached && !editing}<span class="attached" aria-hidden="true"><Icon name="paperclip" size={14} /></span>{/if}
  {#if subtasks && !editing}<span class="subtask-ring" class:idle={subtasks.done === 0}><ProgressRing done={subtasks.done} total={subtasks.total} label="{subtasks.done} of {subtasks.total} subtasks done" title="{subtasks.done} of {subtasks.total} subtasks done" /></span>{/if}
  {#if cover}<span class="cover-thumb" aria-hidden="true"></span>{/if}
</div>

<!-- An empty title gets its name from `aria-label` (an empty button would have none). `data-task-open`:
     the task's open control, where `Enter` / `Space` open the task (M4c A8). -->
{#snippet title()}
  <button
    bind:this={titleButton}
    type="button"
    class="title"
    data-task-title
    aria-label={label === displayTitle ? undefined : label}
    data-drag-handle
    data-task-open
    onclick={onTitleClick}
  >
    {#if marks?.length}{#each markSegments(displayTitle, marks) as seg, i (i)}{#if seg.mark}<mark>{seg.text}</mark>{:else}{seg.text}{/if}{/each}{:else}{displayTitle}{/if}
  </button>
{/snippet}

{#if menu}
  <CommandMenu {commands} at={menu.at} anchor={menu.anchor} {entries} onclose={() => (menu = undefined)} />
{/if}

<style>
  /* A fixed-height pill row (32px, 44px on a coarse pointer, where its controls are 44px too; windowed
     rendering needs one height, also while renaming), --accent on hover. */
  .row {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    box-sizing: border-box;
    height: 32px;
    /* The pill starts at `--inset` (`taskInset`: a little before the checkbox, or before the chevron), the
       checkbox still at `--indent`. */
    --chevron-pull: 1.25rem;
    margin-left: var(--inset);
    padding: 0 var(--space-2) 0 calc(var(--indent) - var(--inset));
    border-radius: var(--radius-control);
    color: var(--foreground);
  }
  .row :global(.box) {
    --input: transparent;
  }
  @media (hover: hover) and (pointer: fine) {
    .row:hover :global(.box) {
      --tone: color-mix(in oklch, var(--muted-foreground) 78%, transparent);
      --tone-hover: var(--foreground);
    }
  }
  .row :global(.check),
  .row :global(.note-mark) {
    width: 1rem;
    height: 1rem;
  }
  @media (pointer: coarse) {
    .row {
      --chevron-pull: 1.5rem;
      height: 44px;
    }
    .row :global(.check),
    .row :global(.note-mark) {
      width: 1.375rem;
      height: 1.375rem;
    }
  }
  .row.two {
    height: 48px;
  }

  @media (pointer: coarse) {
    .row.two {
      height: 56px;
    }
  }
  /* Focus looks (the tint, the actions, the rings below) only while the keyboard drives (`data-input`,
     `ui/input-modality.ts`): a click or an `Esc` leaves none; a row being renamed keeps its tint. */
  .row:hover,
  .row:has(input:not([type="checkbox"]):focus),
  :global(:where(html:not([data-input="pointer"]))) .row:focus-within {
    background: var(--accent);
  }
  /* The row's highlight is the title's focus look (owner 2026-12-21: after a delete gave focus back to the row above, the
     ring around the title read as a heavy frame inside the highlighted row). */
  .title:focus-visible {
    outline: none;
  }
  /* A covered row (spec §4, A3, A4, A5): the sidebar's own colours for the title and the checkbox, the
     photo in a 112 px box at the right end (3 px inset top and bottom, the pill's right radius), masked
     from transparent to opaque. It sits below the row's content (`z-index: -1` in the row's own stacking
     context) and above its hover background. UX polish 4: the title runs over the photo (a short row
     name was cut to "Се…" beside it); a halo of the sidebar's own colour keeps it legible on any picture. */
  .cover {
    position: relative;
    isolation: isolate;
  }
  .cover::before {
    position: absolute;
    z-index: -1;
    top: 3px;
    right: 0;
    bottom: 3px;
    width: 96px;
    border-radius: 0 var(--radius-control) var(--radius-control) 0;
    background:
      linear-gradient(rgb(0 0 0 / var(--cover-dim)), rgb(0 0 0 / var(--cover-dim))),
      var(--cover-img) var(--cover-x) var(--cover-y) / cover no-repeat,
      var(--cover-color);
    opacity: 0.68;
    mask-image: linear-gradient(to right, transparent 0%, rgb(0 0 0 / 0.25) 38%, #000 100%);
    transition: opacity var(--transition-duration-fast) var(--ease-out);
    content: "";
    pointer-events: none;
  }
  .cover .title,
  .cover .edit {
    text-shadow:
      0 0 3px var(--sidebar),
      0 0 8px var(--sidebar);
  }
  /* The subtask ring on a photo (UX polish 2): on a tile of the sidebar's own colour (the ring's own shape,
     `ProgressRing`), so it is a plain row's ring, in the theme's colours, over any picture (Paper round 2, owner:
     cleaner than a dark disc). */
  .cover :global(.progress-ring) {
    background: var(--sidebar);
    box-shadow: 0 0 0 2px var(--sidebar);
  }
  /* The selected slot's tint (Sidebar's `.slot.selected`): the photo almost whole. Then done, then the
     focused row: fainter. While the hover actions show (where the pointer can hover), the photo fades out
     whole: the row is a plain hovered row (the owner, 2026-11-21: the actions' --accent fade covered only
     part of a dimmed photo, which showed again past them). */
  :global(:where(.slot.selected)) .cover::before {
    opacity: 0.9;
  }
  .cover.done::before {
    opacity: 0.45;
  }
  :global(:where(html:not([data-input="pointer"]))) .cover:focus-within::before,
  .cover:has(input:not([type="checkbox"]):focus)::before {
    opacity: 0.3;
  }
  @media (hover: hover) {
    .cover:hover::before,
    .cover:has(.actions:focus-within)::before {
      opacity: 0;
    }
    /* With the photo gone the tile goes too: the hovered row is `--accent`. */
    .cover:hover :global(.progress-ring),
    .cover:has(.actions:focus-within) :global(.progress-ring) {
      background: none;
      box-shadow: none;
    }
  }
  @media (hover: none) {
    .cover::before {
      opacity: 0.3;
    }
  }
  /* The sidebar's Thumbnail look (list covers spec §4.6), as a list row's: a 36 x 20 capsule of the photo at the row's
     end (before the touch actions, which go last), in the control's corner, under the dim, on a hairline; it stays on
     hover. No photo, no halo, no ring tile. */
  .cover-thumb {
    display: none;
  }
  :global([data-sidebar-covers="thumbnail"]) .cover-thumb {
    display: block;
    flex: none;
    width: 36px;
    height: 20px;
    border-radius: var(--radius-control);
    background:
      linear-gradient(rgb(0 0 0 / var(--cover-dim)), rgb(0 0 0 / var(--cover-dim))),
      var(--cover-img) var(--cover-x) var(--cover-y) / cover no-repeat,
      var(--cover-color);
    box-shadow: inset 0 0 0 1px var(--border);
  }
  :global([data-sidebar-covers="thumbnail"]) .cover::before {
    content: none;
  }
  :global([data-sidebar-covers="thumbnail"]) .cover :is(.title, .edit) {
    text-shadow: none;
  }
  :global([data-sidebar-covers="thumbnail"]) .cover :global(.progress-ring) {
    background: none;
    box-shadow: none;
  }
  /* In the indent before the checkbox (pulled back on both sides), so a row with children keeps
     its checkbox where its siblings have theirs; the same pull at every depth, so a list's task's chevron sits under
     its list's dot (owner 2026-11-23) and every deeper row's as far from its checkbox. The
     sidebar's task rows are at depth >= 2, whose indent (34 px and more) has the room; at depth 1
     (8 px) it takes only the indent, so it never sits outside the row (the checkbox then moves right). */
  .chevron {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 1rem;
    height: 1.75rem;
    margin-left: calc(-1 * min(var(--chevron-pull), var(--indent)));
    margin-right: calc(var(--chevron-pull) - 1rem - 0.375rem);
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: color-mix(in oklch, var(--muted-foreground) 60%, transparent);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .row:hover .chevron,
  :global(:where(html:not([data-input="pointer"]))) .row:focus-within .chevron {
    color: var(--secondary-foreground);
  }
  /* A touch target the row's height (44 px) and wider than the glyph, reaching into the indent; above
     the checkbox's own extended target, which would otherwise cover most of the chevron. */
  @media (pointer: coarse) {
    .chevron {
      z-index: 1;
    }
    .chevron::before {
      position: absolute;
      inset: -0.5rem 0 -0.5rem -0.5rem;
      content: "";
    }
  }
  .title,
  .edit {
    flex: 1;
    min-width: 0;
    box-sizing: border-box;
    height: 1.75rem;
    padding: 0 0.125rem;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-13);
    letter-spacing: -0.006em;
    text-align: left;
  }
  .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  .repeat,
  .attached {
    display: inline-flex;
    flex: none;
    color: var(--muted-foreground);
  }
  /* A result's title over its meta line (M4b spec §7.4). */
  .lines {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  .lines .title {
    flex: none;
    height: 1.5rem;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    padding: 0 var(--space-1);
    overflow: hidden;
    color: var(--muted-foreground);
    font-size: var(--text-12);
    white-space: nowrap;
  }
  /* Matched words are bold, as in the palette (no highlight colour). */
  mark {
    background: transparent;
    color: inherit;
    font-weight: 600;
  }
  /* Always the focused field, inside the row's own highlight (`.row:has(input:focus)`): the row is the soft field
     (`ui/TextInput`'s look), the input adds no fill or ring of its own. */
  .edit {
    border-radius: var(--radius-control);
    outline: none;
    background: transparent;
  }
  /* iOS Safari zooms into inputs under 16px. */
  @media (pointer: coarse) {
    .edit {
      font-size: var(--text-16);
    }
  }
  /* The completion moment (spec 2026-11-18-completion-moment §1): the title fades to muted. No strike (owner
     2026-11-24, like the calendar's cards): a done row reads by its muted title and its quiet checked box. */
  .done {
    --primary: color-mix(in oklch, var(--muted-foreground) 24%, var(--sidebar, var(--background)));
    --primary-foreground: color-mix(in oklch, var(--foreground) 72%, transparent);
  }
  .done .title {
    color: var(--muted-foreground);
  }
  @media (prefers-reduced-motion: no-preference) {
    .title {
      transition: color 400ms var(--ease-out);
    }
  }
  /* On the hovered or focused (--accent) row, --muted-foreground is 4.47:1 (light): use the first Loam token that passes. */
  .done:hover .title,
  :global(:where(html:not([data-input="pointer"]))) .done:focus-within .title {
    color: var(--secondary-foreground);
  }
  /* UX polish 4: an empty subtask ring (none done) read as a second checkbox: it keeps its place but shows only
     while the row is hovered or focused; the first done subtask shows it for good. */
  .subtask-ring {
    display: inline-flex;
    flex: none;
  }
  .subtask-ring.idle {
    visibility: hidden;
  }
  .row:hover .subtask-ring.idle,
  :global(:where(html:not([data-input="pointer"]))) .row:focus-within .subtask-ring.idle {
    visibility: visible;
  }
  /* The title and the hover actions. Where the pointer can hover, the actions take no room (the owner,
     2026-11-21: they cut a subtask's title in a narrow sidebar): `.body` is the title's box and the actions
     lie over its right end on the row's --accent, a fade in front of them, while the row is hovered or one
     of them has focus (keyboard focus on the title alone keeps it whole); hidden while renaming. Touch has
     no hover: `.body` is no box, the actions are always shown, in the row's flow at its end (`order`). */
  .body {
    display: contents;
  }
  .actions {
    display: inline-flex;
    flex: none;
    align-items: center;
  }
  @media (hover: hover) {
    .body {
      position: relative;
      display: flex;
      flex: 1;
      align-items: center;
      min-width: 0;
      align-self: stretch;
    }
    .actions {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      padding-left: var(--space-6);
      /* The pill's right end: square corners here, inside the row's padding, would poke out of its curve. */
      border-radius: 0 var(--radius-control) var(--radius-control) 0;
      background: linear-gradient(to right, transparent, var(--accent) var(--space-6));
      opacity: 0;
      /* The fade is paint only: a click on it is the title's (a narrow row's title has its middle under it). */
      pointer-events: none;
    }
    .actions > :global(*) {
      pointer-events: auto;
    }
    /* A focused action shows in every mode: a control holding focus is never invisible (`Esc` hides rings only). */
    .row:hover .actions,
    .actions:focus-within {
      opacity: 1;
    }
    .editing .actions {
      display: none;
    }
  }
  @media (hover: none) {
    .actions {
      order: 1;
    }
  }
  /* The context menu serves a fine pointer; touch has no right-click: it gets the `⋯` button. */
  .more {
    display: none;
  }
  @media (pointer: coarse) {
    .more {
      display: inline-flex;
    }
  }
</style>
