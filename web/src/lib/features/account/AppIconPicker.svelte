<script lang="ts">
  import { t } from "../../core/i18n";
  import { appIconName, appIconUrl, type AppIconStyle } from "../../ui/theme-icon";

  // The app icon's style tiles (app icons spec 2026-11-29 §4): tiles straight on the card, the size and the
  // chosen fill of the theme tiles above them (2 options on Light/Dark where Minimal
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

<div class="tiles" role="radiogroup" aria-label={t("App icon")}>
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
      <img src={appIconUrl(appIconName(o.value, choice), 180)} alt="" width="48" height="48" decoding="async" />
      <span class="label">{o.label}</span>
    </button>
  {/each}
</div>

<style>
  .tiles {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 4px;
    margin: 0 0 var(--space-4);
  }
  .tile {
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
  @media (hover: hover) and (pointer: fine) {
    .tile:hover:enabled:not([aria-checked="true"]) {
      background: color-mix(in oklch, var(--foreground) 4%, transparent);
      color: var(--foreground);
    }
  }
  .tile[aria-checked="true"] {
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
    color: var(--foreground);
    font-weight: 500;
  }
  @media (max-width: 520px) {
    .tiles {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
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
