<script lang="ts">
  import BookOpen from '@lucide/svelte/icons/book-open';
  import BookOpenCheck from '@lucide/svelte/icons/book-open-check';
  import Bookmark from '@lucide/svelte/icons/bookmark';
  import Check from '@lucide/svelte/icons/check';
  import Download from '@lucide/svelte/icons/download';
  import Glasses from '@lucide/svelte/icons/glasses';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Star from '@lucide/svelte/icons/star';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { t as say } from '../../../core/i18n';
  import type { Book } from '../../../life/domain/types';
  import { usePlanner } from '../../../life/planner.svelte';
  import { anchorFloating } from '../../../ui';
  import { useRead } from '../go';
  import { giveBack, isByKeys } from '../ui/give-back';
  import { saveBookFile } from './book-file';
  import { SHELVES } from './book-look';
  import BookForm from './BookForm.svelte';

  /** What can be done with a book, where it was pressed: the right button, a held finger, Shift + F10. */
  interface Props {
    book: Book;
    at: { x: number; y: number };
    onclose: () => void;
    /** Puts it on another shelf; without it the planner does, at the first place. */
    onshelf?: (book: Book, shelf: Book['shelf']) => void;
  }
  let { book, at, onclose, onshelf }: Props = $props();
  const planner = usePlanner();
  const t = $derived(planner.t.books);
  const read = useRead();
  const SHELF_ICONS = { now: Glasses, want: Bookmark, done: BookOpenCheck };

  let list = $state<HTMLElement>();
  let editing = $state(false);
  const opener = document.activeElement;
  const byKeys = isByKeys();

  /** In the top layer: no card cuts it, and its place is counted from the window. */
  function show(menu: HTMLElement) {
    menu.showPopover();
    const stop = anchorFloating(at, menu);
    if (byKeys) menu.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    else menu.focus({ preventScroll: true });
    return stop;
  }

  function close() {
    giveBack(opener, byKeys);
    onclose();
  }
  /** Closed first: what opens next gives the focus back to the book. After that there is no book here, so it is handed on. */
  function choose(run: (book: Book) => void) {
    const chosen = book;
    close();
    run(chosen);
  }
  function edit() {
    giveBack(opener, byKeys);
    editing = true;
  }
  function put(chosen: Book, shelf: Book['shelf']) {
    if (shelf === chosen.shelf) return;
    if (onshelf) onshelf(chosen, shelf);
    else planner.putOnShelf(chosen.id, shelf);
  }

  function keys(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step || !list) return;
    event.preventDefault();
    event.stopPropagation();
    const active = document.activeElement;
    const inStars = active?.closest('.stars');
    const isSideways = event.key === 'ArrowRight' || event.key === 'ArrowLeft';
    if (isSideways && !inStars) return;
    // The stars are one line: up and down pass them as one.
    const stops = [...list.querySelectorAll<HTMLElement>('button:not(:disabled)')].filter((button) =>
      isSideways ? button.closest('.stars') : !button.closest('.stars') || (inStars ? button === active : button.matches(':first-child'))
    );
    const from = stops.indexOf(active as HTMLElement);
    stops[from < 0 ? (step > 0 ? 0 : stops.length - 1) : (from + step + stops.length) % stops.length]?.focus({ preventScroll: true });
  }
  function closeOutside(event: Event) {
    if (!editing && !list?.contains(event.target as Node)) onclose();
  }
</script>

<svelte:window onpointerdowncapture={closeOutside} onscrollcapture={closeOutside} onresize={closeOutside} />

{#if editing}
  <BookForm {book} {onclose} />
{:else}
  <div class="menu book-menu" popover="manual" role="menu" tabindex="-1" aria-label={planner.t.common.optionsFor(book.title)} bind:this={list} {@attach show} onkeydown={keys} oncontextmenu={(event) => event.preventDefault()}>
    {#if book.file}
      <button type="button" role="menuitem" onclick={() => choose(({ id }) => read(id))}><BookOpen size={15} />{book.page > 0 && book.shelf === 'now' ? say('Continue reading') : say('Read')}</button>
      <hr />
    {/if}
    <div class="stars" role="group" aria-label={t.stars}>
      {#each [1, 2, 3, 4, 5] as star (star)}
        {const isLit = $derived(star <= book.stars)}
        <button type="button" role="menuitemradio" aria-label={t.star(star)} aria-checked={star === book.stars} disabled={planner.locked} onclick={() => planner.upd('books', book.id, { stars: star })}>
          <Star size={20} fill={isLit ? '#eab14a' : 'none'} color={isLit ? '#eab14a' : '#b9b2a4'} />
        </button>
      {/each}
    </div>
    <hr />
    {#each SHELVES as shelf (shelf)}
      {const Icon = $derived(SHELF_ICONS[shelf])}
      <button type="button" role="menuitemradio" aria-checked={shelf === book.shelf} disabled={planner.locked} onclick={() => choose((chosen) => put(chosen, shelf))}>
        <Icon size={15} />{t.shelves[shelf]}{#if shelf === book.shelf}<span class="tick"><Check size={15} /></span>{/if}
      </button>
    {/each}
    <hr />
    <button type="button" role="menuitem" disabled={planner.locked} onclick={edit}><Pencil size={15} />{planner.t.common.edit}</button>
    {#if book.file}<button type="button" role="menuitem" onclick={() => choose(({ file }) => void saveBookFile(planner, file!))}><Download size={15} />{say('Save the file')}</button>{/if}
    <button type="button" role="menuitem" disabled={planner.locked} onclick={() => choose(({ id }) => planner.removeBook(id, t.removed))}><Trash2 size={15} />{t.remove}</button>
  </div>
{/if}

<style>
  .book-menu {
    position: fixed;
    inset: 0 auto auto 0;
    min-width: 204px;
    margin: 0;
    border: 0;
    color: var(--ink);
    outline: none;
  }
  .book-menu button:disabled {
    opacity: 0.45;
  }
  .book-menu hr {
    height: 1px;
    margin: 5px 10px;
    border: 0;
    background: var(--line);
  }
  .book-menu .stars {
    justify-content: space-between;
    margin: 6px 10px;
  }
  .tick {
    display: flex;
    margin-inline-start: auto;
  }
</style>
