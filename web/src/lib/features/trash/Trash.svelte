<script lang="ts">
  import { untrack } from "svelte";
  import { t } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import type { SyncEngine } from "../../sync";
  import { Button, Icon, IconButton, NoteMark } from "../../ui";
  import { CommandMenu } from "../../widgets";
  import { trashEntries, TRASH_DAYS, type TrashEntry } from "./entries";

  // The trash panel (M5a spec §7, A18-A25, A30, A35): the sidebar's slot while `app`'s panel is
  // `trash`. One entry per batch (`entries.ts`); every action is a command (`trash.restore`,
  // `trash.purge`, `trash.empty`, `nav.trash` for the ×), nothing here writes the store. The entries
  // are a `$derived` of the engine's reactive batch index and the clock read at derive time (A35,
  // no timer): a pending RESTORE or PURGE takes its rows out of the index at once (ADR 0016), so
  // the entry leaves in the same frame. Not a selection surface (A6): no `data-surface`.
  let {
    engine,
    commands,
    width,
    hidden = false,
  }: {
    engine: SyncEngine;
    commands: Commands;
    /** The panel's width, as the sidebar's (`Sidebar`). */
    width?: string;
    hidden?: boolean;
  } = $props();

  const e = untrack(() => engine);
  const entries = $derived(trashEntries(e, Date.now()));
  const closeLabel = $derived(commands.title("nav.trash"));
  const canEmpty = $derived(commands.available("trash.empty"));

  let root = $state<HTMLElement>();
  let moreWrap = $state<HTMLElement>();
  let closeWrap = $state<HTMLElement>();
  let emptyWrap = $state<HTMLElement>();
  let menu = $state(false);

  const closeButton = () => closeWrap?.querySelector<HTMLButtonElement>("button") ?? undefined;
  /** Focus goes to the header's × (A4: where a keyboard user lands on opening the panel). */
  export function focusHeader() {
    closeButton()?.focus();
  }

  const row = (batch: string) => root?.querySelector<HTMLElement>(`[data-batch="${CSS.escape(batch)}"]`) ?? undefined;
  /** `act`'s button of the entry element `el`, else its other enabled one (a nested entry's Restore is disabled). */
  function buttonOf(el: Element | null | undefined, act: string): HTMLButtonElement | undefined {
    if (!el) return undefined;
    const mine = el.querySelector<HTMLButtonElement>(`button[data-act="${act}"]:not(:disabled)`);
    return mine ?? el.querySelector<HTMLButtonElement>("button[data-act]:not(:disabled)") ?? undefined;
  }

  // A25: `↑` / `↓` keep the column, `Backspace` / `Delete` on an entry are its Delete forever (they
  // must not reach the window's `task.delete`: the default is prevented and `Shell` honours that).
  function onkeydown(ev: KeyboardEvent) {
    if (ev.defaultPrevented || ev.isComposing || !(ev.target instanceof Element)) return;
    const el = ev.target.closest<HTMLElement>("[data-batch]");
    if (!el) return;
    if (ev.key === "Backspace" || ev.key === "Delete") {
      ev.preventDefault();
      const entry = entries.find((x) => x.root.batch === el.dataset.batch);
      if (entry) commands.run("trash.purge", entry.root);
      return;
    }
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    // `shift+arrows` and `alt+arrows` are the commands' (keyboard moves, M4c); only a bare arrow is ours.
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    ev.preventDefault();
    const act = ev.target.closest<HTMLElement>("button[data-act]")?.dataset.act ?? "restore";
    const next = ev.key === "ArrowDown" ? el.nextElementSibling : el.previousElementSibling;
    buttonOf(next, act)?.focus();
  }

  // Focus survival (spec §7.2): the entry holding focus leaves (restored, purged) and focus would
  // fall to the page; it goes to the same button of the next entry, else the previous, else "Empty
  // trash" if enabled, else ×. "Empty trash" holding focus when it becomes disabled (the trash is
  // empty now) hands focus to × the same way. `held` / `heldEmpty` are noted before the DOM update,
  // the move happens after it.
  let held: { batch: string; act: string } | undefined;
  let heldEmpty = false;
  let before: string[] = [];
  const emptyButton = () => emptyWrap?.querySelector<HTMLButtonElement>("button") ?? undefined;
  $effect.pre(() => {
    void entries;
    void canEmpty;
    heldEmpty = untrack(() => document.activeElement === emptyButton());
    const active = untrack(() => document.activeElement);
    const el = active instanceof Element && root?.contains(active) ? active.closest<HTMLElement>("[data-batch]") : null;
    held = el?.dataset.batch ? { batch: el.dataset.batch, act: active instanceof HTMLElement ? (active.dataset.act ?? "restore") : "restore" } : undefined;
  });
  $effect(() => {
    const batches = entries.map((x) => x.root.batch);
    const enabled = canEmpty;
    untrack(() => {
      const wasEmpty = heldEmpty;
      heldEmpty = false;
      if (wasEmpty && !enabled) {
        const active = document.activeElement;
        if (active === null || active === document.body || active === emptyButton()) closeButton()?.focus();
      }
      const h = held;
      const was = before;
      held = undefined;
      before = batches;
      if (h === undefined || batches.includes(h.batch)) return;
      const active = document.activeElement;
      if (active !== null && active !== document.body) return;
      const i = was.indexOf(h.batch);
      const after = was.slice(i + 1).filter((b) => batches.includes(b));
      const prior = was.slice(0, Math.max(i, 0)).filter((b) => batches.includes(b)).reverse();
      const target = [...after, ...prior].map((b) => buttonOf(row(b), h.act)).find((b) => b !== undefined);
      (target ?? emptyWrap?.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? closeButton())?.focus();
    });
  });
</script>

{#snippet kindIcon(kind: TrashEntry["root"]["kind"])}
  <!-- Feather list / check-square / target / tag, drawn here (not in `ui/icons.ts`) so the shell does not carry them. -->
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {#if kind === "list"}
      <line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line>
      <line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line>
    {:else if kind === "task"}
      <polyline points="9 11 12 14 22 4"></polyline><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path>
    {:else if kind === "goal"}
      <circle cx="12" cy="12" r="10"></circle><circle cx="12" cy="12" r="6"></circle><circle cx="12" cy="12" r="2"></circle>
    {:else}
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path><line x1="7" y1="7" x2="7.01" y2="7"></line>
    {/if}
  </svg>
{/snippet}

{#snippet wontDoIcon()}
  <!-- A won't-do task (Won't do 2026-11-22): Feather's x-square in the task icon's place, a labelled image. -->
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label={t("Won't do")}>
    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="9" y1="9" x2="15" y2="15"></line><line x1="15" y1="9" x2="9" y2="15"></line>
  </svg>
{/snippet}

<aside bind:this={root} class="trash" aria-label={t("Trash")} {hidden} style:--sidebar-w={width}>
  <header class="head">
    <h2 class="title">{t("Trash")}</h2>
    <div class="actions">
      <span bind:this={moreWrap}>
        <IconButton label={t("More")} onclick={() => (menu = true)}><Icon name="more-horizontal" size={14} /></IconButton>
      </span>
      <span bind:this={closeWrap}>
        <IconButton label={closeLabel} onclick={() => commands.run("nav.trash")}><Icon name="x" size={14} /></IconButton>
      </span>
    </div>
  </header>
  <div class="bar">
    <span bind:this={emptyWrap}>
      <Button variant="danger" disabled={!canEmpty} onclick={() => commands.run("trash.empty")}>{t("Empty trash")}</Button>
    </span>
    <p class="note">{t("Items are deleted forever after {n} days.", { n: TRASH_DAYS })}</p>
  </div>
  {#if entries.length === 0}
    <p class="status" role="status">{t("Trash is empty")}</p>
  {:else}
    <div class="entries" role="presentation" {onkeydown}>
      <div class="rows" role="list" aria-label={t("Deleted items")}>
        {#each entries as x (x.root.batch)}
          <div class="entry" role="listitem" data-batch={x.root.batch}>
            <span class="kind">{#if x.note}<NoteMark />{:else if x.wontDo}{@render wontDoIcon()}{:else}{@render kindIcon(x.root.kind)}{/if}</span>
            <span class="text">
              <span class="name" data-task-title={x.root.kind === "task" ? "" : undefined} title={x.title}>{x.title}</span>
              <span class="meta">{x.meta}</span>
            </span>
            <span class="buttons">
              <button
                type="button"
                class="act"
                data-act="restore"
                aria-label={t("Restore {name}", { name: x.title })}
                disabled={!commands.available("trash.restore", x.root)}
                onclick={() => commands.run("trash.restore", x.root)}>{t("Restore")}</button
              >
              <button
                type="button"
                class="act danger"
                data-act="purge"
                aria-label={t("Delete {name} forever", { name: x.title })}
                onclick={() => commands.run("trash.purge", x.root)}>{t("Delete forever")}</button
              >
            </span>
          </div>
        {/each}
      </div>
    </div>
  {/if}
</aside>

{#if menu}
  <CommandMenu
    {commands}
    anchor={moreWrap?.querySelector("button") ?? undefined}
    entries={[{ id: "nav.backlog" }, { id: "nav.trash" }]}
    onclose={() => (menu = false)}
  />
{/if}

<style>
  .trash {
    display: flex;
    flex-direction: column;
    flex: none;
    box-sizing: border-box;
    width: var(--sidebar-w, 320px);
    height: 100%;
    margin: 0;
    border: 0;
    overflow: hidden;
    background: transparent;
    color: var(--sidebar-foreground);
  }
  .trash[hidden] {
    display: none;
  }
  @media (max-width: 767px) {
    .trash {
      flex: 1;
      width: 100%;
      height: 100%;
      margin: 0;
      border: 0;
      border-radius: 0;
      background: var(--background);
    }
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 0.625rem var(--space-3) var(--space-2) var(--space-3);
  }
  .title {
    margin: 0;
    font-size: var(--text-14);
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }
  .bar {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    padding: 0 var(--space-3) var(--space-3);
  }
  .note {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .status {
    margin: var(--space-3) var(--space-4);
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .entries {
    flex: 1;
    min-height: 0;
    padding: 0 var(--space-2) var(--space-4);
    overflow-y: auto;
  }
  .entry {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2);
    border-radius: var(--radius-lg);
    /* 200 entries are not windowed (A31): the browser skips style, layout and paint of those off
       screen (they stay focusable and scroll into view). 76px is a fine pointer's entry, 108px a
       coarse one's; `auto` keeps the last rendered size once seen. */
    content-visibility: auto;
    contain-intrinsic-size: auto 76px;
  }
  .kind {
    display: inline-flex;
    flex: none;
    color: var(--muted-foreground);
  }
  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  .name {
    overflow: hidden;
    font-size: var(--text-13);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .buttons {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: var(--space-1);
  }
  .act {
    box-sizing: border-box;
    height: 1.75rem;
    padding: 0 var(--space-3);
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    background: var(--secondary);
    color: var(--secondary-foreground);
    font: inherit;
    font-size: var(--text-13);
    font-weight: 600;
    white-space: nowrap;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .act.danger {
    background: transparent;
    color: var(--pop-red-ink);
  }
  .act:disabled {
    opacity: 0.5;
    cursor: var(--cursor-arrow);
  }
  @media (hover: hover) and (pointer: fine) {
    .act:hover:not(:disabled) {
      background: var(--accent);
      color: var(--accent-foreground);
    }
    .act.danger:hover:not(:disabled) {
      border-color: var(--pop-red-ink);
      background: var(--pop-red-surface);
    }
  }
  @media (pointer: coarse) {
    .act {
      height: 2.75rem;
    }
    .entry {
      contain-intrinsic-size: auto 108px;
    }
  }
</style>
