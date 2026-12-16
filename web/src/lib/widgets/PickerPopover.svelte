<script module lang="ts">
  import type { Hue } from "../model/list";

  export interface PickerOption {
    id: string;
    label: string;
    /** Subtle trailing metadata (parent path when filtering lists, or progress percent for goals). */
    meta?: string;
    /** Nesting depth (1 = top level, >1 = indented). */
    depth?: number;
    /** Colored dot CSS color; omitted automatically when `label` starts with an emoji. */
    dot?: string;
    /** Optional GoalRing rendered instead of a plain dot. */
    ring?: { progress: number; color: Hue };
    /** Marks the currently assigned option with a check mark and `aria-current`. */
    current?: boolean;
    /** Draws a subtle divider above this row (e.g. before "None"). */
    separator?: boolean;
    /** Quiet secondary styling (e.g. "None"). */
    muted?: boolean;
  }
</script>

<script lang="ts">
  import { onMount } from "svelte";
  import { Icon, Popover, nextIndex, type NavKey } from "../ui";
  import GoalRing from "./GoalRing.svelte";

  // Unified anchored searchable picker popover (used by TaskEditor for both List and Goal selection):
  // filter field at top (auto-focused), scrollable listbox below with keyboard navigation (↑/↓/Home/End/Enter/Esc),
  // color dots / goal rings, nested indentation, and a check mark on the current value.
  let {
    anchor,
    label,
    placeholder,
    emptyText = "No matches",
    query = $bindable(""),
    options,
    onpick,
    onclose,
  }: {
    anchor: HTMLElement | null;
    label: string;
    placeholder: string;
    emptyText?: string;
    query?: string;
    options: readonly PickerOption[];
    onpick: (id: string) => void;
    onclose: () => void;
  } = $props();

  const uid = $props.id();
  const startsWithEmoji = (s: string) => /^\p{Extended_Pictographic}/u.test(s.trimStart());

  let input = $state<HTMLInputElement>();
  let activeId = $state<string | undefined>();

  $effect.pre(() => {
    void query;
    activeId = undefined;
  });

  const offs = $derived(options.map(() => false));
  const active = $derived.by(() => {
    const i = options.findIndex((o) => o.id === activeId);
    return i >= 0 ? i : options.length > 0 ? 0 : -1;
  });

  const optionId = (i: number) => `${uid}-opt-${i}`;

  onMount(() => {
    input?.focus({ preventScroll: true });
  });

  $effect(() => {
    if (active >= 0) document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
  });

  function pick(o: PickerOption | undefined) {
    if (!o) return;
    onpick(o.id);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onclose();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const next = nextIndex(active, e.key as NavKey, offs);
      if (next >= 0) activeId = options[next]?.id;
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(options[active]);
    }
  }
</script>

<Popover {anchor} open {label} placement="bottom-start" onclose={onclose}>
  <div class="picker" role="presentation" {onkeydown}>
    <div class="field">
      <Icon name="search" size={14} />
      <input
        bind:this={input}
        bind:value={query}
        class="input"
        type="text"
        role="combobox"
        aria-label={placeholder}
        aria-expanded="true"
        aria-controls="{uid}-list"
        aria-activedescendant={active >= 0 ? optionId(active) : undefined}
        aria-autocomplete="list"
        autocomplete="off"
        spellcheck="false"
        {placeholder}
      />
    </div>
    <div id="{uid}-list" class="list" role="listbox" aria-label={label}>
      {#if options.length === 0}
        <p class="empty" role="status">{emptyText}</p>
      {:else}
        {#each options as o, i (o.id)}
          {#if o.separator}<div class="sep" role="separator"></div>{/if}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <div
            id={optionId(i)}
            class="opt"
            class:active={i === active}
            class:muted={o.muted}
            role="option"
            tabindex="-1"
            aria-selected={i === active}
            aria-current={o.current ? "true" : undefined}
            data-depth={o.depth ?? 1}
            style:--depth={o.depth ?? 1}
            onpointermove={() => (activeId = o.id)}
            onmousedown={(e) => e.preventDefault()}
            onclick={() => pick(o)}
          >
            {#if o.ring}
              <GoalRing progress={o.ring.progress} color={o.ring.color} size={14} />
            {:else if o.dot && !startsWithEmoji(o.label)}
              <span class="dot" style:--dot={o.dot} aria-hidden="true"></span>
            {/if}
            <span class="name">{o.label}</span>
            {#if o.meta}<span class="meta">{o.meta}</span>{/if}
            {#if o.current}<span class="check" aria-hidden="true"><Icon name="check" size={13} /></span>{/if}
          </div>
        {/each}
      {/if}
    </div>
  </div>
</Popover>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    width: 15.5rem;
    max-width: calc(100vw - 1.5rem);
  }
  .field {
    display: flex;
    align-items: center;
    gap: 0.4375rem;
    height: 2.25rem;
    padding: 0 0.6875rem;
    border-bottom: 1px solid color-mix(in oklch, var(--border) 60%, transparent);
    color: color-mix(in oklch, var(--muted-foreground) 72%, transparent);
  }
  .input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--popover-foreground);
    font: inherit;
    font-size: var(--text-13);
  }
  .input::placeholder {
    color: color-mix(in oklch, var(--muted-foreground) 68%, transparent);
  }
  .list {
    max-height: 15rem;
    padding: 0.25rem;
    overflow-y: auto;
    scrollbar-width: thin;
  }
  .sep {
    height: 1px;
    margin: 0.25rem 0.375rem;
    background: color-mix(in oklch, var(--border) 50%, transparent);
  }
  .opt {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    box-sizing: border-box;
    height: 1.875rem;
    padding: 0 0.5rem 0 calc(0.5rem + (var(--depth, 1) - 1) * 0.875rem);
    border-radius: var(--radius-control);
    color: var(--popover-foreground);
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
    user-select: none;
  }
  .opt.muted {
    color: var(--muted-foreground);
  }
  .opt.active {
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .opt :global(.goal-ring) {
    flex: none;
  }
  .dot {
    flex: none;
    width: 0.4375rem;
    height: 0.4375rem;
    margin: 0 0.125rem;
    border-radius: 50%;
    background: var(--dot);
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    flex: none;
    max-width: 45%;
    overflow: hidden;
    color: color-mix(in oklch, var(--muted-foreground) 65%, transparent);
    font-size: var(--text-11);
    font-variant-numeric: tabular-nums;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .check {
    display: inline-flex;
    flex: none;
    color: var(--foreground);
  }
  .empty {
    margin: 0;
    padding: 0.75rem 0.5rem;
    color: var(--muted-foreground);
    font-size: var(--text-12);
    text-align: center;
  }
</style>
