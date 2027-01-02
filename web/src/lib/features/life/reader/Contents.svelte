<script lang="ts">
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { t } from '../../../core/i18n';
  import type { Mark } from '../../../life/domain/types';
  import type { Reading } from './reading.svelte';

  /** The contents, the bookmarks and the quotes: whatever one goes to. `ongo`: a place was chosen. */
  let { reading, ongo }: { reading: Reading; ongo: () => void } = $props();

  const TABS = ['chapters', 'bookmarks', 'quotes'] as const;
  const NAMES = { chapters: t('Contents'), bookmarks: t('Bookmarks'), quotes: t('Quotes') };
  const toc = $derived(reading.doc?.toc ?? []);
  let chosen = $state<(typeof TABS)[number] | null>(null);
  const tab = $derived(chosen ?? (toc.length ? 'chapters' : 'bookmarks'));
  const marks = $derived(tab === 'quotes' ? reading.quotes : reading.bookmarks);

  function go(to: () => Promise<void>) {
    void to();
    ongo();
  }
  /** The chapter that is read now is in sight when the list opens. */
  const here = (line: HTMLElement) => {
    if (line.ariaCurrent) line.scrollIntoView({ block: 'center' });
  };
</script>

{#snippet line(mark: Mark)}
  <li>
    <button type="button" class="mark" onclick={() => go(() => reading.goToMark(mark))}>
      <span class={['words', mark.c]}>{mark.text || t('Page {n}', { n: mark.p })}</span>
      {#if mark.note}<em>{mark.note}</em>{/if}
      <small>{t('Page {n}', { n: mark.p })}</small>
    </button>
    <button type="button" class="rd-icon" aria-label={t('Delete')} disabled={!reading.canMark} onclick={() => reading.removeMark(mark.id)}><Trash2 size={16} /></button>
  </li>
{/snippet}

<div class="contents">
  <div class="tabs" role="tablist">
    {#each TABS as one (one)}<button type="button" role="tab" aria-selected={tab === one} onclick={() => (chosen = one)}>{NAMES[one]}</button>{/each}
  </div>
  <div class="list" role="tabpanel" aria-label={NAMES[tab]}>
    {#if tab === 'chapters'}
      <ol>
        {#each toc as item, i (i)}
          <li>
            <button type="button" class="chapter" style:--depth={Math.min(item.depth, 4)} aria-current={reading.place?.line === i || undefined} {@attach here} onclick={() => go(() => reading.goToLine(i))}>
              <span>{item.title}</span><small>{reading.pageOf(item.s)}</small>
            </button>
          </li>
        {:else}
          <li class="none">{t('This book has no table of contents.')}</li>
        {/each}
      </ol>
    {:else}
      <ul>
        {#each marks as mark (mark.id)}{@render line(mark)}{:else}
          <li class="none">{tab === 'quotes' ? t('Select words on a page to mark them.') : t('A bookmark keeps a page you want to find again.')}</li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

<style>
  .contents {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
  }
  .tabs {
    display: flex;
    gap: 3px;
    padding: 3px;
    border-radius: 13px;
    background: var(--soft);
  }
  .tabs button {
    flex: 1;
    min-height: 34px;
    border: 0;
    border-radius: 10px;
    background: none;
    color: inherit;
    font: inherit;
    cursor: var(--cursor-hand);
  }
  .tabs [aria-selected='true'] {
    background: var(--card);
    box-shadow: 0 1px 4px rgb(0 0 0 / 16%);
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    /* To the panel's edge: the scrollbar runs beside the page numbers, not over them. */
    margin: 0 -18px 0 -8px;
    padding-right: 10px;
  }
  ol,
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
  }
  li + li {
    border-top: 1px solid var(--line);
  }
  .chapter,
  .mark {
    flex: 1;
    min-width: 0;
    border: 0;
    border-radius: 10px;
    background: none;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: var(--cursor-hand);
  }
  .chapter {
    display: flex;
    gap: 14px;
    align-items: baseline;
    min-height: 44px;
    padding: 11px 8px 11px calc(8px + var(--depth) * 16px);
    line-height: 1.35;
  }
  .chapter span {
    flex: 1;
  }
  .chapter[aria-current] {
    font-weight: 650;
  }
  small {
    color: var(--mut);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  .mark {
    display: flex;
    flex-direction: column;
    gap: 5px;
    align-items: flex-start;
    padding: 12px 8px;
    line-height: 1.45;
  }
  .words {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    overflow-wrap: anywhere;
    font-family: var(--book-font);
  }
  .yellow,
  .green,
  .blue,
  .pink {
    padding-left: 10px;
    border-left: 3px solid var(--tint);
  }
  .yellow {
    --tint: #f2c230;
  }
  .green {
    --tint: #79bf6b;
  }
  .blue {
    --tint: #6aaee8;
  }
  .pink {
    --tint: #ec86a5;
  }
  em {
    color: var(--mut);
    overflow-wrap: anywhere;
    font-style: normal;
  }
  .none {
    padding: 32px 16px;
    color: var(--mut);
    line-height: 1.5;
    justify-content: center;
    text-align: center;
  }
  @media (hover: hover) {
    .chapter:hover,
    .mark:hover {
      background: var(--soft);
    }
  }
</style>
