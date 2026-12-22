<script lang="ts">
  import { tick, untrack } from "svelte";
  import { isApplePlatform, type CommandId, type Commands } from "../../commands";
  import type { Search, SearchResult } from "../../search";
  import { prepareRows } from "../../search/fuzzy";
  import type { SyncEngine } from "../../sync";
  import { Dialog, Icon, IconButton, NoteMark, nextIndex, type NavKey } from "../../ui";
  import { isModK } from "./keys";
  import {
    MAX_TASKS,
    commandSnapshot,
    groupCommands,
    highlight,
    listSource,
    rankRows,
    taskInfo,
    taskRows,
    type PaletteRow,
  } from "./palette-rows";
  import { pushRecent, readRecent, type RecentItem } from "./recent";

  // The `⌘K` palette (spec M4a §5). Command rows are a snapshot taken at open (they do not change
  // under the cursor); lists and tasks are read live. Commands and lists are ranked on the main
  // thread in the keystroke's frame; tasks come from the search worker and are appended under the
  // lists when the answer to the latest query arrives (an older answer is dropped), so the rows
  // above never move. Focus stays in the field; the arrows move the active row
  // (`aria-activedescendant`). Choosing records the item in the recent history, closes, and runs
  // the command once the dialog has given focus back (a command that moves focus wins).
  let {
    commands,
    engine,
    search,
    onclose,
    onshortcuts,
    storage = deviceStorage(),
    initial = "",
  }: {
    commands: Commands;
    engine: SyncEngine;
    search: Search;
    onclose: () => void;
    onshortcuts: () => void;
    /** Where the recent history lives: this device's `localStorage` by default, `null` for none (the live demo, ADR 0042). */
    storage?: Storage | null;
    /** The query it opens with: what was typed before its chunk had loaded. */
    initial?: string;
  } = $props();

  const uid = $props.id();
  const recentStore = untrack(() => storage) ?? undefined;
  const apple = isApplePlatform();

  /** `localStorage`, or nothing where reading the accessor throws (blocked storage). */
  function deviceStorage(): Storage | undefined {
    try {
      return localStorage;
    } catch {
      return undefined;
    }
  }

  // Taken once, at open; prepared now so the first keystroke costs no more than the others (its
  // cost belongs to the open-to-paint budget, spec §11.2).
  const snapshot = untrack(() => commandSnapshot(commands, apple));
  prepareRows(snapshot);
  const recent: RecentItem[] = readRecent(recentStore);

  const lists = $derived.by(() => {
    const l = listSource(engine);
    prepareRows(l);
    return l;
  });
  const info = (id: string) => taskInfo(engine, id);

  let query = $state(untrack(() => initial));
  let hits = $state.raw<Pick<SearchResult, "open" | "done">>({ open: [], done: [] });
  let seq = 0;
  let active = $state(0);
  let listEl = $state<HTMLElement>();
  let scrolled = $state(false);

  // Each query asks the worker; only the answer to the latest one is shown, and the previous task
  // rows stay until it arrives. An empty query has no task rows.
  $effect(() => {
    const q = query;
    untrack(() => {
      const mine = ++seq;
      active = 0;
      scrolled = false;
      listEl?.scrollTo(0, 0);
      if (q.trim() === "") {
        hits = { open: [], done: [] };
        return;
      }
      // Plain text (no `#tag` filter in the palette, M4b A15); the search admits the done hits
      // the store does not hold before it answers, so an archived task's row is a store task; `total`
      // keeps it to the rows shown (open first), so no archived task enters memory unseen (A10).
      void search.query({ text: q }, { open: MAX_TASKS, done: MAX_TASKS, total: MAX_TASKS }).then((r) => {
        if (mine === seq) hits = r;
      });
    });
  });

  const searching = $derived(query.trim() !== "");
  const ranked = $derived(rankRows(query, snapshot, lists, recent, info));
  const tasks = $derived(taskRows(hits, info));
  const sections = $derived(
    searching
      ? [
          { key: "commands", label: "Commands", rows: ranked.commands },
          { key: "lists", label: "Lists", rows: ranked.lists },
          { key: "tasks", label: "Tasks", rows: tasks as PaletteRow[] },
        ].filter((s) => s.rows.length > 0)
      : [
          ...(ranked.recent.length > 0 ? [{ key: "recent", label: "Recent", rows: ranked.recent }] : []),
          ...groupCommands(ranked.commands),
        ],
  );
  const flat = $derived(sections.flatMap((s) => s.rows));
  /** Index into `flat` where each section starts. */
  const starts = $derived.by(() => {
    let at = 0;
    return sections.map((s) => {
      const start = at;
      at += s.rows.length;
      return start;
    });
  });
  const current = $derived(flat.length === 0 ? -1 : Math.min(active, flat.length - 1));
  const rowId = (i: number) => `${uid}-row-${i}`;

  $effect(() => {
    if (current >= 0) document.getElementById(rowId(current))?.scrollIntoView({ block: "nearest" });
  });

  function recentItem(row: PaletteRow): RecentItem {
    if (row.kind === "command") return row.args === undefined ? { type: "command", id: row.id } : { type: "command", id: row.id, args: row.args };
    return { type: row.kind, id: row.id };
  }

  // The per-id argument types cannot be checked for a runtime row; `when` validates them, and a
  // command that became unavailable since the snapshot does nothing.
  type Loose = { run(id: CommandId, args?: unknown): unknown };

  async function choose(row: PaletteRow | undefined) {
    if (!row) return;
    pushRecent(recentStore, recentItem(row));
    onclose();
    await tick();
    const loose = commands as unknown as Loose;
    if (row.kind === "command") loose.run(row.id, row.args);
    else if (row.kind === "list") commands.run("list.reveal", { id: row.id });
    else commands.run("task.open", { id: row.id });
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (isModK(e, apple)) {
      e.preventDefault();
      e.stopPropagation();
      onclose();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const next = nextIndex(current, e.key as NavKey, flat.map(() => false));
      if (next >= 0) active = next;
    } else if (e.key === "Enter") {
      e.preventDefault();
      void choose(flat[current]);
    }
  }
</script>

<Dialog labelledby="{uid}-label" size="sm" placement="top" padding="none" sheet dataAttrs={{ "data-overlay": "palette" }} {onclose}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="palette" {onkeydown}>
    <span id="{uid}-label" class="sr-only">Command palette</span>
    <div class="field">
      <Icon name="search" size={16} />
      <input
        bind:value={query}
        class="input"
        type="text"
        role="combobox"
        aria-label="Search or run a command"
        aria-expanded="true"
        aria-controls="{uid}-list"
        aria-activedescendant={current >= 0 ? rowId(current) : undefined}
        aria-autocomplete="list"
        autocomplete="off"
        spellcheck="false"
        placeholder="Search or run a command"
      />
      <!-- The full-screen sheet on a phone has no Esc: its way out (narrow or coarse pointer). -->
      <span class="close"><IconButton label="Close" onclick={onclose}><Icon name="x" /></IconButton></span>
    </div>
    <!-- A press anywhere in the list (a row, a header, the padding, "No results") keeps focus in the field. -->
    <div
      id="{uid}-list"
      bind:this={listEl}
      class="list"
      class:scrolled
      role="listbox"
      aria-label="Results"
      tabindex="-1"
      onmousedown={(e) => e.preventDefault()}
      onscroll={(e) => (scrolled = e.currentTarget.scrollTop > 2)}
    >
      {#each sections as section, si (section.key)}
        {@const groupedCommand = !searching && section.key !== "recent"}
        <div class="group" role="group" aria-labelledby="{uid}-{section.key}">
          <div id="{uid}-{section.key}" class="header" role="presentation">{section.label}</div>
          {#each section.rows as row, ri (`${row.kind}:${row.id}:${row.kind === "command" ? JSON.stringify(row.args) : ""}`)}
            {@const i = starts[si]! + ri}
            <!-- Focus stays in the field and the keyboard works through it (aria-activedescendant); a row only takes the pointer. -->
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <div
              id={rowId(i)}
              class="row"
              class:active={i === current}
              role="option"
              tabindex="-1"
              aria-selected={i === current}
              onpointermove={() => (active = i)}
              onclick={() => void choose(row)}
            >
              {#if row.kind !== "command"}
                <span class="lead" aria-hidden={row.kind === "task" && row.note ? undefined : "true"}>
                  {#if row.kind === "list"}
                    <span class="dot" style:background={row.color}></span>
                  {:else if row.kind === "task" && row.note}
                    <NoteMark />
                  {:else if row.kind === "task"}
                    <span class="check" class:done={row.done && !row.wontDo} data-mark={row.wontDo ? "cross" : "check"}>{#if row.wontDo}<Icon name="x" size={16} />{:else if row.done}<Icon name="check" size={16} />{/if}</span>
                  {/if}
                </span>
              {/if}
              <span class="title" class:done={row.kind === "task" && row.done} data-task-title={row.kind === "task" ? "" : undefined}
                >{#each highlight(row.title, row.kind === "task" ? undefined : row.match?.ranges) as part, pi (pi)}{#if part.bold}<b>{part.text}</b>{:else}{part.text}{/if}{/each}</span
              >
              {#if row.kind === "task" && row.backlog}<span class="backlog">Backlog</span>{/if}
              {#if row.context && !(groupedCommand && row.kind === "command")}<span class="context" class:cmd={row.kind === "command"}>{row.context}</span>{/if}
              {#if row.kind === "command" && row.hint}<span class="hint">{#each row.hint.split(" ") as k, ki (ki)}<kbd class="key">{k}</kbd>{/each}</span>{/if}
            </div>
          {/each}
        </div>
      {:else}
        <div class="empty" role="presentation">No results</div>
      {/each}
    </div>
    <div class="footer">
      <span class="tips" aria-hidden="true"><kbd class="key">↑↓</kbd> Navigate <kbd class="key">↵</kbd> Select</span>
      <button type="button" class="link" onclick={onshortcuts}>Keyboard shortcuts <kbd class="key">?</kbd></button>
    </div>
  </div>
</Dialog>

<style>
  .palette {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .field {
    display: flex;
    flex: none;
    align-items: center;
    gap: 0.625rem;
    padding: 0 1.125rem;
    border-bottom: 1px solid color-mix(in oklch, var(--border) 60%, transparent);
    color: var(--muted-foreground);
  }
  .input {
    flex: 1;
    min-width: 0;
    height: 3rem;
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: 0.9375rem;
  }
  .close {
    display: none;
    margin-right: calc(-1 * var(--space-2));
  }
  @media (max-width: 47.9375rem), (pointer: coarse) {
    .close {
      display: flex;
    }
  }
  .input::placeholder {
    color: var(--muted-foreground);
  }
  .list {
    flex: 1;
    min-height: 0;
    max-height: min(26rem, 60vh);
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: none;
    padding: 0.375rem var(--space-2) var(--space-4);
    mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent);
  }
  .list.scrolled {
    mask-image: linear-gradient(to bottom, transparent, #000 18px, #000 calc(100% - 28px), transparent);
  }
  .list::-webkit-scrollbar {
    display: none;
  }
  /* The sheet below 768 px: the list takes the whole height. */
  @media (max-width: 47.9375rem) {
    .list {
      max-height: none;
    }
  }
  .header {
    padding: var(--space-2) 0.625rem var(--space-1);
    color: color-mix(in oklch, var(--muted-foreground) 78%, transparent);
    font-size: var(--text-11);
    font-weight: 500;
    letter-spacing: 0.02em;
  }
  .group + .group .header {
    margin-top: var(--space-2);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    box-sizing: border-box;
    min-height: 2.125rem;
    padding: 0 0.625rem;
    border-radius: var(--radius-control);
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
    outline: none;
  }
  @media (pointer: coarse) {
    .row {
      min-height: 2.75rem;
    }
  }
  .row.active {
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
    color: var(--accent-foreground);
  }
  .lead {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 1rem;
    color: color-mix(in oklch, var(--muted-foreground) 68%, transparent);
  }
  .dot {
    width: 0.5625rem;
    height: 0.5625rem;
    border-radius: var(--radius-full);
  }
  .check {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: 0.875rem;
    height: 0.875rem;
    border: 1.5px solid var(--muted-foreground);
    border-radius: var(--radius-control);
  }
  .check.done {
    border-color: var(--primary);
    background: var(--primary);
    color: var(--primary-foreground);
  }
  /* A won't-do task (Won't do 2026-11-22): its resting box with the ✕ in the muted ink, not the done fill. */
  .check[data-mark="cross"] {
    color: var(--muted-foreground);
  }
  .title {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title b {
    font-weight: 600;
  }
  .title.done {
    color: var(--muted-foreground);
  }
  .context {
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
    color: color-mix(in oklch, var(--muted-foreground) 65%, transparent);
    font-size: var(--text-11);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .context.cmd {
    color: color-mix(in oklch, var(--muted-foreground) 48%, transparent);
    text-align: right;
  }
  /* A backlog task's mark (M5a A17): a small caps label before the context. */
  .backlog {
    flex: none;
    color: var(--muted-foreground);
    font-size: var(--text-11);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .hint {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.25rem;
    margin-left: auto;
  }
  .key {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.25rem;
    height: 1.25rem;
    padding: 0 0.3125rem;
    border-radius: min(var(--radius-sm), 0.3125rem);
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--foreground) 9%, transparent);
    color: var(--muted-foreground);
    font-family: var(--font-mono);
    font-size: var(--text-11);
    line-height: 1;
  }
  /* On the --accent surface of the active row, --muted-foreground is 4.47:1 (light): use the first Loam token that passes. */
  .row.active .backlog,
  .row.active .lead,
  .row.active .title.done {
    color: var(--secondary-foreground);
  }
  .row.active .context {
    color: color-mix(in oklch, var(--secondary-foreground) 70%, transparent);
  }
  .row.active .key {
    background: color-mix(in oklch, var(--foreground) 10%, transparent);
    color: var(--secondary-foreground);
  }
  .empty {
    padding: var(--space-4) var(--space-3);
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .footer {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: 0.4375rem var(--space-2) 0.4375rem 1.125rem;
    border-top: 1px solid color-mix(in oklch, var(--border) 60%, transparent);
  }
  .tips {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    color: color-mix(in oklch, var(--muted-foreground) 72%, transparent);
    font-size: var(--text-11);
  }
  .tips .key + .key {
    margin-left: 0.25rem;
  }
  @media (max-width: 480px) {
    .tips {
      display: none;
    }
    .footer {
      justify-content: flex-end;
    }
  }
  .link {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-12);
    cursor: var(--cursor-hand);
  }
  @media (hover: hover) and (pointer: fine) {
    .link:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
</style>
