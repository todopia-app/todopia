<script lang="ts">
  import { appIconName, appIconUrl, type AppIconStyle } from "../../ui/theme-icon";

  // The app icon's three styles as tiles (app icons spec 2026-11-29 §4): each shows the chosen theme's icon in that
  // style (Standard: the brand mark), as a home screen draws it. A radio group like `Segmented`: controlled, arrow keys
  // choose the neighbour and move focus to it, only the chosen tile is a tab stop, choosing the chosen one does nothing.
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
    <button
      bind:this={buttons[i]}
      type="button"
      class="tile"
      role="radio"
      aria-checked={o.value === value}
      tabindex={o.value === value ? 0 : -1}
      title={o.title}
      data-style={o.value}
      onclick={() => o.value !== value && onselect(o.value)}
      onkeydown={(e) => onkeydown(e, i)}
    >
      <img src={appIconUrl(appIconName(o.value, choice), 180)} alt="" width="56" height="56" decoding="async" />
      <span class="label">{o.label}</span>
    </button>
  {/each}
</div>

<style>
  .tiles {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-5);
    padding: var(--space-2) 0;
  }
  .tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-2);
    padding: 0;
    border: 0;
    background: none;
    color: var(--secondary-foreground);
    font: inherit;
    font-size: var(--text-15);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  /* A home screen's corner (about 22.5 % of the side); the chosen one ringed as the theme picker's tile. */
  img {
    display: block;
    width: 3.5rem;
    height: 3.5rem;
    border-radius: 22.5%;
    transition: box-shadow var(--transition-duration-fast) var(--ease-out);
  }
  @media (hover: hover) and (pointer: fine) {
    .tile:hover:enabled img {
      box-shadow:
        0 0 0 2px var(--background),
        0 0 0 3px var(--muted-foreground);
    }
  }
  .tile[aria-checked="true"] {
    color: var(--foreground);
  }
  .tile[aria-checked="true"] img {
    box-shadow:
      0 0 0 2px var(--background),
      0 0 0 4px var(--brand);
  }
  .tile:focus-visible {
    outline: none;
  }
  /* The ring only while the keyboard drives (`data-input`, `ui/input-modality.ts`). */
  :global(:where(html:not([data-input="pointer"]))) .tile:focus-visible img {
    outline: 2px solid var(--ring);
    outline-offset: 6px;
  }
</style>
