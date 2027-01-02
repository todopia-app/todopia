<script lang="ts">
  import { t } from '../../../core/i18n';
  import type { Reading } from './reading.svelte';

  /** A footnote, beside the place it was asked from. */
  let { reading }: { reading: Reading } = $props();
  const note = $derived(reading.note!);
  let width = $state(0);
  let height = $state(0);
  const GAP = 12;
  const left = $derived(Math.min(innerWidth - width - GAP, Math.max(GAP, note.box.left + note.box.width / 2 - width / 2)));
  const below = $derived(note.box.top + note.box.height + GAP);
  const top = $derived(below + height < innerHeight - GAP ? below : Math.max(GAP, note.box.top - height - GAP));
</script>

<!-- Its markup was built from our own list of elements (`clean.ts`), never from the book's text. -->
<div class="note book-text" role="note" aria-label={t('Note')} style:left="{left}px" style:top="{top}px" bind:offsetWidth={width} bind:offsetHeight={height} {@attach (card) => card.replaceChildren(note.content)}></div>

<style>
  .note {
    z-index: 30;
    width: max-content;
    max-width: min(440px, calc(100vw - 24px));
    max-height: min(46vh, 420px);
    padding: 16px 20px;
    overflow-y: auto;
    overscroll-behavior: contain;
    border-radius: 18px;
    background: var(--card);
    box-shadow:
      0 0 0 1px var(--line),
      0 12px 40px rgb(0 0 0 / 24%);
    font-size: calc(var(--book-size) * 0.86);
    line-height: 1.5;
    text-align: start;
    user-select: text;
  }
  .note :global(*) {
    text-indent: 0;
  }
</style>
