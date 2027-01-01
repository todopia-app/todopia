<script lang="ts">
  import Pencil from '@lucide/svelte/icons/pencil';
  import Star from '@lucide/svelte/icons/star';
  import type { Book } from '../../../life/domain/types';
  import { usePlanner } from '../../../life/planner.svelte';
  import Modal from '../ui/Modal.svelte';
  import Select from '../ui/Select.svelte';
  import { longestWord, SHELVES } from './book-look';
  import BookForm from './BookForm.svelte';
  import Cover from './Cover.svelte';

  let { book: opened, onclose }: { book: Book; onclose: () => void } = $props();
  const planner = usePlanner();
  const t = $derived(planner.t.books);

  /** The book as it is now; the one passed in may be older. */
  const book = $derived(planner.s.books.find(({ id }) => id === opened.id) ?? opened);
  /** The page under the finger; it counts when the finger lets go. */
  let turning = $state<number | null>(null);
  const page = $derived(turning ?? book.page);

  function turn(to: number) {
    turning = null;
    if (to === book.page) return;
    planner.turnPage(book.id, to);
  }
  function rate(stars: number) {
    planner.upd('books', book.id, { stars });
  }
  let editing = $state(false);

  function remove() {
    planner.removeWithUndo('books', book.id, t.removed);
    onclose();
  }
</script>

{#if editing}
  <BookForm {book} onclose={() => (editing = false)} />
{:else}
<Modal {onclose} width={500} label={book.title}>
  <div class="bookm">
    <Cover {book} width={150} />
    <div>
      <h2 style:--longest={longestWord(book.title)}><span>{book.title}</span></h2>
      <p>{book.author}</p>
      <p class="label">{t.pageOf(page, book.pages)}</p>
      <input
        type="range"
        aria-label={t.page}
        disabled={planner.locked}
        max={book.pages}
        value={page}
        style:--p="{(page / book.pages) * 100}%"
        oninput={(event) => (turning = event.currentTarget.valueAsNumber)}
        onchange={(event) => turn(event.currentTarget.valueAsNumber)}
      />
      <div class="stars" role="group" aria-label={t.stars}>
        {#each [1, 2, 3, 4, 5] as star (star)}
          {const isLit = $derived(star <= book.stars)}
          <button type="button" aria-label={t.star(star)} aria-pressed={star === book.stars} disabled={planner.locked} onclick={() => rate(star)}>
            <Star size={21} fill={isLit ? '#eab14a' : 'none'} color={isLit ? '#eab14a' : '#b9b2a4'} />
          </button>
        {/each}
      </div>
      <Select
        label={t.shelf}
        items={SHELVES.map((shelf) => [shelf, t.shelves[shelf]] as const)}
        disabled={planner.locked}
        value={book.shelf}
        onchange={(shelf) => {
          planner.putOnShelf(book.id, shelf);
        }}
      />
      <div class="acts">
        <button type="button" class="chip lg" disabled={planner.locked} onclick={() => (editing = true)}><Pencil size={14} />{planner.t.common.edit}</button>
        <button type="button" class="link" disabled={planner.locked} onclick={remove}>{t.remove}</button>
      </div>
    </div>
  </div>
</Modal>
{/if}

<style>
  .acts .chip {
    background: var(--row);
  }
  .acts .link {
    margin-top: 0;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    margin-top: 14px;
  }
</style>
