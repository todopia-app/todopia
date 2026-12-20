<script lang="ts">
  import { Icon } from "../../ui";
  import { appIconName, appIconUrl, type AppIconStyle } from "../../ui/theme-icon";

  // The app icon's style tiles (app icons spec 2026-11-29 §4): sits inside a recessed `--background` tray
  // matching the other Appearance previews, with full-width equal cards (2 options on Light/Dark where Minimal
  // and Standard are identical; 3 options on custom themes). A radio group like `Segmented`: controlled, arrow
  // keys move and select, only the chosen tile is a tab stop.
  let {
    value,
    choice,
    options,
    onselect,
  }: {
    value: AppIconStyle;
    choice: { theme: string; light: string };
    options: readonly { value: AppIconStyle; label: string; title?: string }[];
    onselect: (value: AppIconStyle) => void;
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

<div class="tiles" role="radiogroup" aria-label="App icon">
  {#each options as o, i (o.value)}
    {@const checked = o.value === value}
    <button
      bind:this={buttons[i]}
      type="button"
      class="tile"
      role="radio"
      aria-checked={checked}
      tabindex={checked ? 0 : -1}
      title={o.title}
      data-style={o.value}
      onclick={() => !checked && onselect(o.value)}
      onkeydown={(e) => onkeydown(e, i)}
    >
      {#if checked}
        <span class="check" aria-hidden="true"><Icon name="check" size={12} /></span>
      {/if}
      <img src={appIconUrl(appIconName(o.value, choice), 180)} alt="" width="48" height="48" decoding="async" />
      <span class="label">{o.label}</span>
    </button>
  {/each}
</div>

<style>
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
    gap: 6px;
    padding: 6px;
    margin: 0 0 var(--space-3);
    border-radius: var(--radius-md);
    background: var(--background);
  }
  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-2);
    border: 0;
    border-radius: min(var(--radius-control), 0.625rem);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-12);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  img {
    display: block;
    width: 3rem;
    height: 3rem;
    border-radius: 22.5%;
    box-shadow: 0 2px 8px rgb(0 0 0 / 0.18);
  }
  .check {
    position: absolute;
    top: 8px;
    right: 8px;
    display: inline-flex;
    color: var(--foreground);
    opacity: 0.72;
  }
  @media (hover: hover) and (pointer: fine) {
    .tile:hover:enabled:not([aria-checked="true"]) {
      background: color-mix(in oklch, var(--foreground) 4%, transparent);
      color: var(--foreground);
    }
  }
  .tile[aria-checked="true"] {
    background: var(--card);
    color: var(--foreground);
    font-weight: 500;
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--foreground) 12%, transparent);
  }
  .tile:focus-visible {
    outline: none;
  }
  /* The ring only while the keyboard drives (`data-input`, `ui/input-modality.ts`). */
  :global(:where(html:not([data-input="pointer"]))) .tile:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: -2px;
  }
</style>
