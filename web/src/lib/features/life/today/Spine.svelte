<script lang="ts">
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { Book } from '../../../life/domain/types';
  import CoverArt from '../art/CoverArt.svelte';
  import CoverPicture from './CoverPicture.svelte';
  import { longestWord, spineInk, spineSize } from './book-look';

  interface Props extends Pick<HTMLButtonAttributes, 'oncontextmenu' | 'onpointerdown' | 'onkeydown'> {
    book: Book;
    /** Its place on the shelf: books slide in one after another. */
    index?: number;
    onclick: () => void;
  }
  let { book, index = 0, onclick, ...rest }: Props = $props();

  const size = $derived(spineSize(book.title));
  const look = $derived(spineInk(book.c));
</script>

<button
  type="button"
  class="spine"
  style:--c={book.c}
  style:--w="{size.width}px"
  style:--h="{size.height}px"
  style:--ink={look.ink}
  style:--band={look.band}
  style:animation-delay="{Math.min(index, 20) * 45}ms"
  aria-label={book.title}
  {onclick}
  {...rest}
>
  <span class="sp"><em>{book.title}</em></span>
  <span class="cv"><b style:--longest={longestWord(book.title)}>{book.title}</b><small>{book.author}</small><CoverArt art={book.art} color={book.c} />{#if book.cover}<CoverPicture id={book.cover} />{/if}</span>
</button>
