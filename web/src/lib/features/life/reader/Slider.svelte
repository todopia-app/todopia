<script lang="ts">
  import { t } from '../../../core/i18n';
  import { isByKeys } from '../ui/give-back';
  import type { Reading } from './reading.svelte';

  /** The whole book as a line, with its chapters. It goes there when it is let go; until then it says where that is. */
  let { reading }: { reading: Reading } = $props();

  let held = $state<number | null>(null);
  const share = $derived(held ?? reading.place?.share ?? 0);
  const pages = $derived(reading.book?.pages ?? 1);
  const page = $derived(held === null ? (reading.place?.page ?? 1) : Math.min(pages, Math.floor(held * pages) + 1));
  const ticks = $derived(reading.chapters.length <= 60 ? reading.chapters.filter((at) => at > 0.005) : []);

  function drop({ currentTarget }: { currentTarget: HTMLInputElement }) {
    const to = held;
    if (to === null) return;
    // Let go by a hand it gives the keys back to the pages.
    if (!isByKeys()) currentTarget.blur();
    void reading.goToShare(to).then(() => (held = null));
  }
</script>

<div class="slider">
  {#if held !== null}<output style:left="{share * 100}%">{page}</output>{/if}
  <div class="ticks">{#each ticks as at (at)}<i style:left="{at * 100}%"></i>{/each}</div>
  <input type="range" aria-label={t('Place in the book')} aria-valuetext={t('{page} of {pages}', { page, pages })} min="0" max="1" step="0.0005" value={share} style:--p="{share * 100}%" oninput={(event) => (held = event.currentTarget.valueAsNumber)} onchange={drop} />
</div>

<style>
  .slider {
    position: relative;
    display: flex;
    flex: 1;
    align-items: center;
    height: 30px;
  }
  input {
    position: relative;
    width: 100%;
    height: 30px;
    margin: 0;
    appearance: none;
    background: none;
    cursor: var(--cursor-hand);
  }
  input::-webkit-slider-runnable-track {
    height: 3px;
    border-radius: 2px;
    background: linear-gradient(90deg, var(--ink) var(--p), var(--line) var(--p));
  }
  input::-moz-range-track {
    height: 3px;
    border-radius: 2px;
    background: linear-gradient(90deg, var(--ink) var(--p), var(--line) var(--p));
  }
  input::-webkit-slider-thumb {
    width: 16px;
    height: 16px;
    margin-top: -6.5px;
    appearance: none;
    border: 0;
    border-radius: 50%;
    background: var(--ink);
    box-shadow: 0 0 0 3px var(--card);
  }
  input::-moz-range-thumb {
    width: 16px;
    height: 16px;
    border: 0;
    border-radius: 50%;
    background: var(--ink);
    box-shadow: 0 0 0 3px var(--card);
  }
  /* Keys light the knob; a frame around the whole line is too much. */
  input:focus-visible {
    outline: none !important;
  }
  :global(:where(html:not([data-input='pointer']))) input:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 6px color-mix(in srgb, var(--ink) 22%, transparent);
  }
  :global(:where(html:not([data-input='pointer']))) input:focus-visible::-moz-range-thumb {
    box-shadow: 0 0 0 6px color-mix(in srgb, var(--ink) 22%, transparent);
  }
  .ticks {
    position: absolute;
    inset: 0 8px;
    pointer-events: none;
  }
  .ticks i {
    position: absolute;
    top: 9px;
    width: 1px;
    height: 12px;
    background: color-mix(in srgb, var(--ink) 26%, transparent);
  }
  output {
    position: absolute;
    bottom: 32px;
    z-index: 1;
    padding: 5px 11px;
    border-radius: 12px;
    background: var(--ink);
    color: var(--paper);
    font-variant-numeric: tabular-nums;
    transform: translateX(-50%);
    pointer-events: none;
  }
</style>
