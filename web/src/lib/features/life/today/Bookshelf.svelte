<script lang="ts">
  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
  import Plus from '@lucide/svelte/icons/plus';
  import { onShelf, readIn } from '../../../life/domain/books';
  import type { Book } from '../../../life/domain/types';
  import Lamp from '../art/Lamp.svelte';
  import { pauseOffScreen } from '../art/pause';
  import Radio from '../art/Radio.svelte';
  import { usePlanner } from '../../../life/planner.svelte';
  import { useRead } from '../go';
  import { holdFrom, menuKeyAt } from '../pages/parts/pointer';
  import AtPage from './AtPage.svelte';
  import BookForm from './BookForm.svelte';
  import BookMenu from './BookMenu.svelte';
  import BookModal from './BookModal.svelte';
  import Cover from './Cover.svelte';
  import Spine from './Spine.svelte';

  const planner = usePlanner();
  const t = $derived(planner.t.books);
  const books = $derived(planner.s.books);
  const finished = $derived(onShelf(books, 'done'));
  const reading = $derived(onShelf(books, 'now'));
  const readThisYear = $derived(readIn(books, Number(planner.s.day.slice(0, 4))));

  /** Two books show their covers; more of them stand beside with the ones that wait. */
  const COVERS = 2;
  const alsoReading = $derived(reading.slice(COVERS, COVERS + 6));
  const waiting = $derived(onShelf(books, 'want').slice(0, Math.max(0, 4 - alsoReading.length)));
  const SECOND_SHELF = 11;

  let openedId = $state<string | null>(null);
  const opened = $derived(books.find(({ id }) => id === openedId));
  let adding = $state(false);

  const read = useRead();
  function open(book: Book) {
    if (book.file) read(book.id);
    else openedId = book.id;
  }
  let menu = $state.raw<{ id: string; at: { x: number; y: number } } | null>(null);
  const menuBook = $derived(books.find(({ id }) => id === menu?.id));
  /** The right button, a finger that holds, Shift + F10: what can be done with the book. */
  const asks = (book: Book) => ({
    oncontextmenu: (event: MouseEvent) => {
      event.preventDefault();
      menu = { id: book.id, at: { x: event.clientX, y: event.clientY } };
    },
    onpointerdown: (event: PointerEvent) => holdFrom(event, (at) => (menu = { id: book.id, at })),
    onkeydown: (event: KeyboardEvent) => {
      const at = menuKeyAt(event);
      if (!at) return;
      event.preventDefault();
      menu = { id: book.id, at };
    }
  });
  function add() {
    adding = true;
  }
</script>

<section class="card lib" {@attach pauseOffScreen}>
  <div class="ch">
    <h2>{t.title} {#if readThisYear}<small>{t.readThisYear(readThisYear)}</small>{/if}</h2>
    <div class="row">
      <button type="button" class="rnd d" aria-label={planner.t.common.addBook} disabled={planner.locked} onclick={add}><Plus size={16} /></button>
      <a class="rnd d" aria-label={t.openLibrary} href="/app/library"><ArrowUpRight size={16} /></a>
    </div>
  </div>
  <div class="shelf">
    {#each reading.slice(0, COVERS) as book (book.id)}
      <div class="now" role="group" aria-label={book.title} {...asks(book)}><Cover {book} onclick={() => open(book)} /><AtPage {book} /></div>
    {/each}
    {#if alsoReading.length}
      <div class="spines also" title={t.alsoReading}>{#each alsoReading as book, i (book.id)}<Spine {book} index={i} onclick={() => open(book)} {...asks(book)} />{/each}</div>
    {/if}
    <div class="spines r">{#each waiting as book, i (book.id)}<Spine {book} index={i} onclick={() => open(book)} {...asks(book)} />{/each}</div>
    <Radio />
  </div>
  <div class="shelf">
    <div class="spines">{#each finished.slice(0, SECOND_SHELF) as book, i (book.id)}<Spine {book} index={i} onclick={() => open(book)} {...asks(book)} />{/each}</div>
    <Lamp />
  </div>
</section>
{#if opened}<BookModal book={opened} onclose={() => (openedId = null)} />{/if}
{#if menu && menuBook}{#key menu}<BookMenu book={menuBook} at={menu.at} onclose={() => (menu = null)} />{/key}{/if}
{#if adding}<BookForm onclose={() => (adding = false)} />{/if}
