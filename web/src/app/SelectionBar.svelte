<script lang="ts">
  import { t as tr, tn } from "../lib/core/i18n";
  import { isApplePlatform, type CommandId, type Commands, type SubjectSet } from "../lib/commands";
  import { TaskStatus } from "../lib/core/pb/todopia/sync/v1/entities_pb";
  import { isClosed } from "../lib/model/task";
  import type { SyncEngine } from "../lib/sync";
  import { Icon } from "../lib/ui";
  import { CommandMenu, formatShortcut } from "../lib/widgets";

  // The selection bar (multi-selection spec §8, R13): a floating view of registry commands over a
  // multi-set, like `⌘K` — no store write of its own. `Shell` mounts it (a lazy chunk) with the set's
  // size and the engine; it shows from 2 items on and fades out below (its last count stays while it does). It has two
  // kinds: `tasks` (the task set's actions) and `lists` (a list set, ADR 0039: Move to…, Delete and ✕, over `list.pickParent`
  // and `list.delete`); the fading bar keeps the plan it last had, its kind too. A top-level
  // button with no available variant is disabled with a reason; inside `Date ▾` / `Priority ▾` the
  // `CommandMenu` drops the unavailable entries. `onlift` hears how far the toasts must stand above the bar (px) while
  // it shows, 0 once it closes: `Shell` hands it to `ToastHost`.
  let {
    commands,
    engine,
    count,
    kind = "tasks",
    onlift,
  }: { commands: Commands; engine: Pick<SyncEngine, "tasks">; count: number; kind?: "tasks" | "lists"; onlift?: (px: number) => void } = $props();

  // The per-id argument types cannot be checked for a runtime entry (as `CommandMenu`).
  type Loose = {
    available(id: CommandId, args?: unknown): boolean;
    title(id: CommandId, args?: unknown): string;
    run(id: CommandId, args?: unknown): unknown;
  };
  const loose = $derived(commands as unknown as Loose);
  const apple = isApplePlatform();
  const NOT_AVAILABLE = tr("Not available for these tasks");

  const open = $derived(count >= 2);
  let last = 2;
  const shown = $derived.by(() => {
    if (open) last = count;
    return last;
  });

  type Entry = { id: CommandId; args: unknown };
  type Action = { entry: Entry | undefined; enabled: boolean; title: string; tip: string };

  /** The command's first variant (a set form: its set is the selection) as a button's action. */
  function action(id: CommandId, plain = false): Action {
    const args = plain ? undefined : commands.variants(id)?.[0];
    if (!plain && args === undefined) return { entry: undefined, enabled: false, title: "", tip: NOT_AVAILABLE };
    const enabled = loose.available(id, args);
    const title = loose.title(id, args);
    const k = commands.keyFor(id, args);
    return { entry: { id, args }, enabled, title, tip: !enabled ? NOT_AVAILABLE : k === undefined ? title : `${title} (${formatShortcut(k, apple)})` };
  }

  const variants = (id: CommandId): Entry[] => (commands.variants(id) ?? []).map((args) => ({ id, args }));
  // What the buttons show is read while the bar is open only: once the set is gone the commands have no
  // subject, and the bar fades out with what it last showed.
  type ListPlan = { kind: "lists"; move: Action; remove: Action; clear: Action };
  type TaskPlan = {
    kind: "tasks";
    done: Action;
    /** Complete while any live member that can be done is open (not done, not won't do: Won't do 2026-11-22; a note never is; none left: the button is disabled), else Reopen: `task.toggleDone`'s set form decides the same way (spec §5.1). */
    completes: boolean;
    list: Action;
    remove: Action;
    clear: Action;
    date: Entry[];
    priority: Entry[];
    dateOn: boolean;
    priorityOn: boolean;
  };
  type Plan = TaskPlan | ListPlan;
  let kept: Plan | undefined;
  const plan = $derived.by((): Plan | undefined => {
    if (!open) return kept;
    if (kind === "lists") return (kept = { kind: "lists", move: action("list.pickParent"), remove: action("list.delete"), clear: action("selection.clear", true) });
    const date = [...variants("task.shift"), ...variants("task.schedulePreset")];
    const priority = variants("task.setPriority");
    const done = action("task.toggleDone");
    const live = ((done.entry?.args as SubjectSet | undefined)?.items ?? []).map((i) => engine.tasks.get(i.id)).filter((t) => t && !t.deletedAt && t.status !== TaskStatus.NOTE);
    return (kept = {
      kind: "tasks",
      done,
      completes: live.length === 0 || live.some((t) => !isClosed(t!)),
      list: action("task.pickList"),
      remove: action("task.delete"),
      clear: action("selection.clear", true),
      date,
      priority,
      dateOn: date.some((e) => loose.available(e.id, e.args)),
      priorityOn: priority.some((e) => loose.available(e.id, e.args)),
    });
  });

  // While it shows, the bar lifts the toasts above itself (`onlift`, which `Shell` hands to `ToastHost`): its own
  // height (a coarse pointer makes the buttons taller) plus a gap. Never a custom property on `<html>`: an inline style
  // change on the root recalculates the style of the whole document (≈ 18 ms with 10 000 tasks and the 500-card week).
  let height = $state(0);
  let used = $state(false);
  $effect(() => {
    if (open) used = true;
  });
  $effect(() => {
    if (!open) return;
    onlift?.(height + 8);
    return () => onlift?.(0);
  });

  // Focus inside the bar when it closes (✕ or Delete by keyboard) goes back to where it came from, else to the
  // calendar's Tab stop, before `inert` would drop it to <body>.
  let root = $state<HTMLElement>();
  let returnTo: Element | null = null;
  $effect.pre(() => {
    if (open || !root?.contains(document.activeElement)) return;
    const to = returnTo?.isConnected ? returnTo : document.querySelector('[data-surface="calendar"] [tabindex="0"]');
    (to as HTMLElement | null)?.focus();
  });

  let menu = $state<{ kind: "date" | "priority"; anchor: HTMLElement } | null>(null);
  $effect(() => {
    if (!open) menu = null;
  });
  const toggle = (kind: "date" | "priority", e: MouseEvent) => (menu = menu?.kind === kind ? null : { kind, anchor: e.currentTarget as HTMLElement });
  const go = (a: Action | undefined) => a?.entry && loose.run(a.entry.id, a.entry.args);
</script>

<div
  class="bar"
  class:open
  class:used
  bind:this={root}
  bind:offsetHeight={height}
  role="toolbar"
  aria-label={tr("Selection")}
  aria-hidden={!open}
  inert={!open}
  data-selection-own
  onfocusin={(e) => {
    if (!root?.contains(e.relatedTarget as Node | null)) returnTo = e.relatedTarget as Element | null;
  }}
>
  <span class="count" aria-live="polite">{(plan?.kind ?? kind) === "lists" ? tn(shown, "{n} list", "{n} lists") : tn(shown, "{n} selected", "{n} selected")}</span>
  {#if plan?.kind === "lists"}
    {@const { move, remove, clear } = plan}
    <button type="button" class="btn" disabled={!move.enabled} title={move.tip} onclick={() => go(move)}>{tr("Move to…")}</button>
    <button type="button" class="btn icon" disabled={!remove.enabled} aria-label={remove.title || tr("Delete")} title={remove.tip} onclick={() => go(remove)}>
      <Icon name="trash-2" size={16} />
    </button>
    <button type="button" class="btn icon" disabled={!clear.enabled} aria-label={tr("Clear selection")} title={clear.tip} onclick={() => go(clear)}>
      <Icon name="x" size={16} />
    </button>
  {:else if plan}
    {@const { done, list, remove, clear } = plan}
    <button type="button" class="btn" disabled={!done.enabled} title={done.tip} onclick={() => go(done)}>
      {plan.completes ? tr("Complete") : tr("Reopen")}
    </button>
    <button
      type="button"
      class="btn"
      disabled={!plan.dateOn}
      title={plan.dateOn ? tr("Date") : NOT_AVAILABLE}
      aria-haspopup="menu"
      aria-expanded={menu?.kind === "date"}
      onclick={(e) => toggle("date", e)}
    >
      {tr("Date")} <Icon name="chevron-down" size={16} />
    </button>
    <button type="button" class="btn" disabled={!list.enabled} title={list.tip} onclick={() => go(list)}>{tr("List…")}</button>
    <button
      type="button"
      class="btn"
      disabled={!plan.priorityOn}
      title={plan.priorityOn ? tr("Priority") : NOT_AVAILABLE}
      aria-haspopup="menu"
      aria-expanded={menu?.kind === "priority"}
      onclick={(e) => toggle("priority", e)}
    >
      {tr("Priority")} <Icon name="chevron-down" size={16} />
    </button>
    <button type="button" class="btn icon" disabled={!remove.enabled} aria-label={remove.title || tr("Delete")} title={remove.tip} onclick={() => go(remove)}>
      <Icon name="trash-2" size={16} />
    </button>
    <button type="button" class="btn icon" disabled={!clear.enabled} aria-label={tr("Clear selection")} title={clear.tip} onclick={() => go(clear)}>
      <Icon name="x" size={16} />
    </button>
  {/if}
</div>

{#if menu && plan?.kind === "tasks"}
  <CommandMenu
    {commands}
    entries={menu.kind === "date" ? plan.date : plan.priority}
    anchor={menu.anchor}
    onclose={() => (menu = null)}
  />
{/if}

<style>
  /* Loam's flat pill: popover surface, hairline border, large shadow; bottom centre above the content. */
  .bar {
    position: fixed;
    z-index: var(--z-popover);
    left: 0;
    right: 0;
    bottom: var(--space-5);
    box-sizing: border-box;
    width: max-content;
    max-width: calc(100% - 2 * var(--space-4));
    margin: 0 auto;
    display: flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1);
    border: 1px solid var(--theme-sidebar-frame, color-mix(in oklch, var(--border) 60%, transparent));
    border-radius: var(--radius-menu);
    background: var(--popover);
    color: var(--popover-foreground);
    font-size: var(--text-13);
    box-shadow: var(--shadow-lg);
    opacity: 0;
    visibility: hidden;
    translate: 0 var(--space-2);
  }
  /* Only once it has been open: a sheet that comes after the markup would fade it out on the first screen (Safari, 2026-12-23). */
  .bar.open,
  .bar.used {
    transition:
      opacity var(--transition-duration-base) var(--ease-out),
      translate var(--transition-duration-base) var(--ease-out),
      visibility 0s linear var(--transition-duration-base);
  }
  .bar.open {
    opacity: 1;
    visibility: visible;
    translate: 0;
    transition-delay: 0s;
  }
  /* Narrow: the width minus the gutter; the actions wrap to a second row rather than hide (the toast lift follows the height). */
  @media (max-width: 767px) {
    .bar {
      /* Above the strip of lists (`--foot`, `Shell`). */
      bottom: calc(var(--foot, 0px) + var(--space-4));
      width: auto;
      flex-wrap: wrap;
      justify-content: center;
      overflow: visible;
      border-radius: var(--radius-menu);
    }
  }
  .count {
    flex: none;
    padding: 0 var(--space-2) 0 var(--space-3);
    color: var(--muted-foreground);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  /* Loam's ghost pill button: 32px, 44px on a coarse pointer. */
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    gap: var(--space-1);
    box-sizing: border-box;
    height: 2rem;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: inherit;
    font: inherit;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    cursor: var(--cursor-hand);
    user-select: none;
    touch-action: manipulation;
    transition: scale var(--transition-duration-fast) var(--ease-out);
  }
  .icon {
    width: 2rem;
    padding: 0;
    color: var(--muted-foreground);
  }
  @media (hover: hover) and (pointer: fine) {
    .btn:hover:not(:disabled) {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  .btn:active:not(:disabled) {
    scale: 0.96;
  }
  .btn:disabled {
    opacity: 0.5;
    cursor: var(--cursor-arrow);
  }
  @media (pointer: coarse) {
    .btn {
      height: 2.75rem;
    }
    .icon {
      width: 2.75rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .bar,
    .btn {
      transition: none;
    }
  }
</style>
