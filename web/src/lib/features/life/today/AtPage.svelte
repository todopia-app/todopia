<script lang="ts">
  import type { Book } from '../../../life/domain/types';
  import { usePlanner } from '../../../life/planner.svelte';

  /** The page you are on, beside the cover. */
  let { book }: { book: Pick<Book, 'page' | 'pages'> } = $props();
  const t = $derived(usePlanner().t.books);
</script>

<div title={t.pageOf(book.page, book.pages)}><b>{book.page}</b><span>{t.of(book.pages)}</span></div>
