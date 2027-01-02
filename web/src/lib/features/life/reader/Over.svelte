<script lang="ts">
  import { t } from '../../../core/i18n';
  import type { Reading } from './reading.svelte';

  /** Behind the last page. Nothing is moved on the shelf until the person says so. */
  let { reading, title, onclose }: { reading: Reading; title: string; onclose: () => void } = $props();
  const isDone = $derived(reading.book?.shelf === 'done');

  function finish() {
    reading.finish();
    onclose();
  }
</script>

<div class="over" role="alertdialog" aria-label={t('The end')}>
  <div>
    <small>{t('The end')}</small>
    <b>{title}</b>
    {#if isDone || !reading.canMark}
      <button type="button" class="rd-btn" onclick={onclose}>{t('Back to the books')}</button>
    {:else}
      <button type="button" class="rd-btn" onclick={finish}>{t('I have finished it')}</button>
    {/if}
    <button type="button" class="rd-btn quiet" onclick={() => (reading.isOver = false)}>{t('Keep reading')}</button>
  </div>
</div>

<style>
  .over {
    position: absolute;
    inset: 0;
    z-index: 40;
    display: grid;
    place-items: center;
    padding: 24px;
    background: color-mix(in srgb, var(--paper) 82%, transparent);
    backdrop-filter: blur(8px);
  }
  .over > div {
    display: flex;
    flex-direction: column;
    gap: 12px;
    align-items: stretch;
    width: min(320px, 100%);
    text-align: center;
  }
  b {
    margin-bottom: 14px;
    font: 500 24px/1.3 var(--book-font);
  }
  small {
    color: var(--mut);
    font-size: 14px;
  }
</style>
