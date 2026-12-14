<script lang="ts" module>
  export interface SegmentedOption<T extends string> {
    value: T;
    label: string;
    /** Tooltip (the command's title, say). */
    title?: string;
  }
</script>

<script lang="ts" generics="V extends string">
  // A labelled radio group of two or more options (Loam's muted track, the chosen option raised).
  // Controlled: it holds no state, `onselect` asks the owner for a change and `value` says what is
  // chosen. Arrow keys choose the neighbour (and move focus to it); only the chosen option is a tab
  // stop. Choosing the chosen option does nothing.
  let {
    label,
    options,
    value,
    onselect,
  }: {
    label: string;
    options: readonly SegmentedOption<V>[];
    value: V;
    onselect: (value: V) => void;
  } = $props();

  let buttons = $state<HTMLButtonElement[]>([]);

  function onkeydown(e: KeyboardEvent, index: number) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const next = (index + step + options.length) % options.length;
    onselect(options[next]!.value);
    buttons[next]?.focus();
  }
</script>

<div class="segmented" role="radiogroup" aria-label={label}>
  {#each options as o, i (o.value)}
    <button
      bind:this={buttons[i]}
      type="button"
      class="option"
      role="radio"
      aria-checked={o.value === value}
      tabindex={o.value === value ? 0 : -1}
      title={o.title}
      onclick={() => o.value !== value && onselect(o.value)}
      onkeydown={(e) => onkeydown(e, i)}>{o.label}</button
    >
  {/each}
</div>

<style>
  .segmented {
    display: inline-flex;
    flex: none;
    padding: 0.125rem;
    border-radius: calc(var(--radius-control) + 0.125rem);
    background: var(--muted);
  }
  .option {
    display: inline-flex;
    align-items: center;
    gap: 0.125rem;
    height: 1.5rem;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--secondary-foreground);
    font: inherit;
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
    transition:
      background-color var(--transition-duration-fast) var(--ease-out),
      color var(--transition-duration-fast) var(--ease-out);
  }
  .option[aria-checked="true"] {
    background: var(--background);
    color: var(--foreground);
    box-shadow: var(--shadow-xs);
    cursor: var(--cursor-arrow);
  }
  @media (pointer: coarse) {
    .option {
      position: relative;
      height: 2.5rem;
    }
    /* A 44 px touch target around the 40 px option (the track's inner height plus its padding):
       an inset pseudo-element, no visual change. */
    .option::before {
      content: "";
      position: absolute;
      inset: -0.125rem 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .option {
      transition: none;
    }
  }
  @media (hover: hover) and (pointer: fine) {
    .option[aria-checked="false"]:hover {
      color: var(--foreground);
    }
  }
</style>
