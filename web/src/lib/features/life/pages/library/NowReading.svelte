<script lang="ts">
  import type { Book } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';

  /** Beside the cover of a book that is being read: how far one is, and nothing else. */
  let { book }: { book: Pick<Book, 'page' | 'pages'> } = $props();
  const planner = usePlanner();
  const t = $derived(planner.t.books);
  /** Rounded down: a book that is not finished never says 100 %. */
  const share = $derived(Math.floor((book.page / book.pages) * 100) / 100);
</script>

<div class="reading" title={t.pageOf(book.page, book.pages)}>
  <strong>{book.page}</strong>
  <p>{t.of(book.pages)}{#if share > 0}<span>{planner.f.percent(share)}</span>{/if}</p>
</div>

<style>
  .reading {
    width: 116px;
    text-align: start;
    font-variant-numeric: tabular-nums;
  }
  strong {
    display: block;
    font: 400 46px/1 var(--serif);
  }
  p {
    display: flex;
    gap: 7px;
    align-items: baseline;
    margin: 7px 0 0;
    font-size: 13px;
    line-height: 1.3;
    white-space: nowrap;
    opacity: 0.9;
  }
  span::before {
    content: '·';
    margin-inline-end: 7px;
  }
</style>
