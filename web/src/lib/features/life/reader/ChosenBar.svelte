<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy';
  import Headphones from '@lucide/svelte/icons/headphones';
  import NotebookPen from '@lucide/svelte/icons/notebook-pen';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { t } from '../../../core/i18n';
  import { QUOTE_COLOURS, type QuoteColour } from '../../../life/reading/types';
  import type { Reading } from './reading.svelte';

  /** What can be done with the chosen words. `low`: at the bottom, where a phone's own menu of the selection is not. */
  let { reading, low }: { reading: Reading; low: boolean } = $props();

  const chosen = $derived(reading.chosen!);
  const COLOURS: Record<QuoteColour, [name: string, value: string]> = { yellow: [t('Yellow'), '#ffd84d'], green: [t('Green'), '#93d685'], blue: [t('Blue'), '#8cc4f4'], pink: [t('Pink'), '#f6a3bd'] };
  let isWriting = $state(false);
  let note = $state('');
  let width = $state(0);
  let height = $state(0);

  const GAP = 10;
  const place = $derived.by(() => {
    if (low) return undefined;
    const { box } = chosen;
    const left = Math.min(innerWidth - width - GAP, Math.max(GAP, box.left + box.width / 2 - width / 2));
    const above = box.top - height - GAP;
    return `left:${left}px;top:${above > GAP ? above : Math.min(innerHeight - height - GAP, box.top + box.height + GAP)}px`;
  });

  function write() {
    const mark = chosen.mark ?? reading.quote('yellow');
    if (!mark) return;
    note = mark.note ?? '';
    isWriting = true;
  }
  function keep() {
    if (chosen.mark) reading.annotate(chosen.mark.id, note);
    isWriting = false;
    reading.unchoose();
  }
  function copy() {
    void navigator.clipboard?.writeText(chosen.text).catch(() => {});
    reading.unchoose();
  }
</script>

<!-- The selection stays while its bar is pressed. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class={['bar', { low }]} style={place} bind:offsetWidth={width} bind:offsetHeight={height} onpointerdown={(event) => !isWriting && event.preventDefault()}>
  {#if isWriting}
    <textarea
      {@attach (field) => field.focus()}
      rows="3"
      placeholder={t('Your note')}
      aria-label={t('Your note')}
      bind:value={note}
      onkeydown={(event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) keep();
      }}
    ></textarea>
    <button type="button" class="rd-btn" onclick={keep}>{t('Save')}</button>
  {:else}
    {#if reading.canMark}
      {#each QUOTE_COLOURS as colour (colour)}
        <button type="button" class="colour" aria-label={COLOURS[colour][0]} aria-pressed={chosen.mark?.c === colour} style:--c={COLOURS[colour][1]} onclick={() => reading.quote(colour)}></button>
      {/each}
      <span></span>
      <button type="button" class="rd-icon" aria-label={t('Write a note')} title={t('Write a note')} onclick={write}><NotebookPen size={18} /></button>
    {/if}
    <button type="button" class="rd-icon" aria-label={t('Copy')} title={t('Copy')} onclick={copy}><Copy size={18} /></button>
    {#if reading.voice}<button type="button" class="rd-icon" aria-label={t('Listen from here')} title={t('Listen from here')} onclick={() => reading.listen()}><Headphones size={18} /></button>{/if}
    {#if chosen.mark && reading.canMark}<button type="button" class="rd-icon" aria-label={t('Delete')} title={t('Delete')} onclick={() => reading.removeMark(chosen.mark!.id)}><Trash2 size={18} /></button>{/if}
    {#if chosen.mark?.note}<p>{chosen.mark.note}</p>{/if}
  {/if}
</div>

<style>
  .bar {
    position: absolute;
    z-index: 30;
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
    max-width: min(360px, calc(100vw - 20px));
    padding: 5px 7px;
    border-radius: 18px;
    background: var(--card);
    box-shadow:
      0 0 0 1px var(--line),
      0 10px 34px rgb(0 0 0 / 22%);
  }
  .bar.low {
    right: 10px;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 12px);
    left: 10px;
    justify-content: center;
    margin: auto;
  }
  .colour {
    display: grid;
    place-items: center;
    width: 36px;
    height: 38px;
    padding: 0;
    border: 0;
    background: none;
    cursor: var(--cursor-hand);
  }
  .colour::before {
    content: '';
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--c);
  }
  .colour[aria-pressed='true']::before {
    box-shadow:
      0 0 0 2px var(--card),
      0 0 0 3.5px var(--ink);
  }
  span {
    width: 1px;
    height: 22px;
    margin: 0 4px;
    background: var(--line);
  }
  p {
    flex-basis: 100%;
    max-height: 30vh;
    margin: 2px 6px 6px;
    overflow-y: auto;
    overflow-wrap: anywhere;
    line-height: 1.45;
    white-space: pre-wrap;
  }
  textarea {
    width: 320px;
    max-width: 100%;
    padding: 9px 10px;
    border: 0;
    border-radius: 12px;
    background: var(--soft);
    color: inherit;
    font: inherit;
    font-size: 16px;
    line-height: 1.4;
    resize: none;
    outline: none !important;
  }
  .bar .rd-btn {
    margin: 2px 0 2px auto;
  }
</style>
