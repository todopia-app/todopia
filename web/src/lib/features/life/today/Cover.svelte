<script lang="ts">
  import type { Book } from '../../../life/domain/types';
  import CoverArt from '../art/CoverArt.svelte';
  import { coverInk, longestWord } from './book-look';
  import CoverPicture from './CoverPicture.svelte';

  interface Props {
    book: Pick<Book, 'title' | 'author' | 'c' | 'art' | 'cover'>;
    /** In pixels. */
    width?: number;
    /** Without it the cover is only a picture. */
    onclick?: () => void;
  }
  /** What the front keeps free beside its words. */
  const PADDING = 28;
  let { book, width = 92, onclick }: Props = $props();
</script>

<div class="cover" style:--c={book.c} style:--ink={coverInk(book.c)} style:width="{width}px" style:--room="{width - PADDING}px">
  <div class="front" aria-hidden="true">
    <b style:--longest={longestWord(book.title)}>{book.title}</b>
    <small>{book.author}</small>
    <CoverArt art={book.art} color={book.c} />
    {#if book.cover}<CoverPicture id={book.cover} />{/if}
    <i></i>
  </div>
  <div class="pg"></div>
  {#if onclick}<button type="button" class="hit" aria-label={book.title} {onclick}></button>{/if}
</div>
