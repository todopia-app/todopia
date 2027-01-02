<script lang="ts">
  import { untrack } from 'svelte';
  import { t as say } from '../../../core/i18n';
  import { newId } from '../../../life/domain/misc';
  import type { Book } from '../../../life/domain/types';
  import { usePlanner } from '../../../life/planner.svelte';
  import Modal from '../ui/Modal.svelte';
  import Select from '../ui/Select.svelte';
  import { freshLook, SHELVES } from './book-look';
  import Cover from './Cover.svelte';
  import CoverField from './CoverField.svelte';
  import FileField from './FileField.svelte';
  import type { NewFile } from './take-file';

  /** A new book, or one that is there. `cover`: the picture that was dropped on the shelf. */
  let { book, cover, onclose }: { book?: Book; cover?: string; onclose: () => void } = $props();
  const planner = usePlanner();
  const t = $derived(planner.t.books);
  const common = $derived(planner.t.common);

  let draft = $state(
    untrack(() => ({
      title: book?.title ?? '',
      author: book?.author ?? '',
      shelf: book?.shelf ?? ('want' as Book['shelf'])
    }))
  );
  let look = $state<Pick<Book, 'c' | 'art' | 'cover'>>(untrack(() => ({ ...(book ? { c: book.c, art: book.art } : freshLook(planner.s.books)), cover: book?.cover ?? cover })));
  let pages = $state<number | null>(untrack(() => book?.pages ?? 300));
  let file = $state.raw(untrack(() => book?.file));
  const title = $derived(draft.title.trim());
  const heading = $derived(book ? say('Edit the book') : common.addBook);

  /** What the person has written stays; the pages are the file's. */
  function fill(taken: NewFile) {
    draft.title ||= taken.title;
    draft.author ||= taken.author;
    pages = taken.pages;
    look.cover ??= taken.cover;
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    if (!title) return;
    const count = Math.max(1, Math.round(pages ?? 1));
    const said = { title, author: draft.author.trim(), pages: count, c: look.c, art: look.art, cover: look.cover, file };
    if (book) {
      planner.upd('books', book.id, (now) => ({
        ...said,
        page: now.shelf === 'done' ? count : Math.min(now.page, count),
        // A place in another file means nothing.
        ...(file?.id !== now.file?.id && { spot: undefined })
      }));
      if (draft.shelf !== book.shelf) planner.putOnShelf(book.id, draft.shelf);
    } else {
      planner.add('books', { ...said, id: newId(), shelf: draft.shelf, page: draft.shelf === 'done' ? count : 0, stars: 0, at: planner.now().getTime() }, 'first');
    }
    onclose();
  }
</script>

<Modal {onclose} width={540} label={heading}>
  <h2>{heading}</h2>
  <form onsubmit={save}>
    <div class="bookm">
      <Cover book={{ ...look, author: draft.author, title: draft.title || t.bookTitle }} width={138} />
      <div class="flds">
        <!-- svelte-ignore a11y_autofocus -->
        <input autofocus placeholder={t.bookTitle} aria-label={t.bookTitle} bind:value={draft.title} />
        <input placeholder={t.author} aria-label={t.author} bind:value={draft.author} />
        <div class="row">
          <input type="number" min="1" inputmode="numeric" aria-label={t.pages} disabled={file !== undefined} bind:value={pages} />
          <Select label={t.shelf} items={SHELVES.map((shelf) => [shelf, t.shelves[shelf]] as const)} bind:value={draft.shelf} />
        </div>
        <FileField bind:file ontaken={fill} />
        <CoverField bind:look />
      </div>
    </div>
    <div class="row end"><button class="btn" disabled={!title || planner.locked}>{book ? common.save : t.add}</button></div>
  </form>
</Modal>
