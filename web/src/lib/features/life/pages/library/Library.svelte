<script lang="ts">
  import BookUp from '@lucide/svelte/icons/book-up';
  import Plus from '@lucide/svelte/icons/plus';
  import Shuffle from '@lucide/svelte/icons/shuffle';
  import { flushSync, onDestroy, tick, untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { MediaQuery } from 'svelte/reactivity';
  import { fade } from 'svelte/transition';
  import { t as say } from '../../../../core/i18n';
  import { onShelf, pageOn, pagesRead } from '../../../../life/domain/books';
  import type { Book } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import Lamp from '../../art/Lamp.svelte';
  import { pauseOffScreen } from '../../art/pause';
  import Radio from '../../art/Radio.svelte';
  import { useRead } from '../../go';
  import { PHONE } from '../../phone';
  import BookForm from '../../today/BookForm.svelte';
  import { BOOK_FILES, bookFrom, problemOf, takeFile, withFile } from '../../today/book-file';
  import BookMenu from '../../today/BookMenu.svelte';
  import BookModal from '../../today/BookModal.svelte';
  import Cover from '../../today/Cover.svelte';
  import { carriesFiles, pictureIn } from '../../today/pictures';
  import Spine from '../../today/Spine.svelte';
  import PageHead from '../../ui/PageHead.svelte';
  import Empty from '../parts/Empty.svelte';
  import { dragFrom, holdFrom, menuKeyAt } from '../parts/pointer';
  import Carried, { poseOf, type Pose } from './Carried.svelte';
  import NowReading from './NowReading.svelte';
  import { nearest, placeByKey, SHELF_ORDER, slotsOf, type Place, type Shelf, type Slot } from './racks';

  const planner = usePlanner();
  const t = $derived(planner.t.library);
  const phone = new MediaQuery(PHONE);
  const books = $derived(planner.s.books);
  const shelves = $derived({ now: onShelf(books, 'now'), want: onShelf(books, 'want'), done: onShelf(books, 'done') });
  const coverWidth = $derived(phone.current ? { now: 112, want: 86 } : { now: 168, want: 124 });
  /** In pixels, with what stays free beside it: a waiting book, a finished one, one that is being read with its page, the lamp. */
  const ROOM = { want: 144, done: 33, now: 324, lamp: 130 };
  let width = $state(0);
  /** The boards, from end to end. */
  const across = $derived(width - 44);
  /** The waiting and the finished ones share a board while both fit on it, with room for one more. */
  const sides = $derived.by(() => {
    const want = 36 + (shelves.want.length + 1) * ROOM.want;
    const done = 256 + shelves.done.length * ROOM.done;
    if (phone.current || want + done > across) return null;
    return Math.round(Math.min(Math.max(want, across / 2), across - done));
  });
  /** The lamp stands by the book that is being read; with none it is at the end, and with too many there is no room for it. */
  const lampAt = $derived.by(() => {
    const open = shelves.now.filter(({ id }) => id !== held?.book.id).length + (held?.to.shelf === 'now' ? 1 : 0);
    const end = across - ROOM.lamp;
    const at = open && shelves.now.length ? 30 + open * ROOM.now : end;
    return phone.current || at > end ? null : at;
  });
  const SLIDE_MS = 220;
  /** So near to the edge of the page, in pixels, the shelves begin to roll. */
  const EDGE = 90;
  /** A held book that went no further than this was not carried. */
  const STILL = 8;

  let openedId = $state<string | null>(null);
  const opened = $derived(books.find((book) => book.id === openedId));
  /** A book of one's own opens to be read; of another one there is only what the shelf knows. */
  function open(book: Book) {
    if (book.file) read(book.id);
    else openedId = book.id;
  }
  let menu = $state.raw<{ id: string; at: { x: number; y: number } } | null>(null);
  const menuBook = $derived(books.find((book) => book.id === menu?.id));
  function openMenu(event: MouseEvent, book: Book) {
    event.preventDefault();
    // A finger that holds a book gets this event too; its menu comes when the book is let go where it was.
    if (!held) menu = { id: book.id, at: { x: event.clientX, y: event.clientY } };
  }
  /** The form for a new book; with the picture that was dropped on the shelves. */
  let adding = $state.raw<{ cover?: string } | null>(null);
  let said = $state('');
  /* ---------- Carrying a book to another place ---------- */

  /** The book in the hand, and the place that is kept free for it: the book itself stands there, unseen. */
  let held = $state.raw<{ id: number; book: Book; from: Place; to: Place } | null>(null);
  /** The books in the air: the held one, and those that still glide to their places. */
  interface Flight {
    id: number;
    book: Book;
    shelf: Shelf;
    grip: { x: number; y: number };
    pose: Pose;
    scroller: HTMLElement | null;
    isLanding: boolean;
  }
  let flights = $state.raw<Flight[]>([]);
  const flyers: Record<number, Carried> = {};
  let flown = 0;
  /** From the first move on books no longer come in one by one, as they do when the page opens. */
  let isArranged = $state(false);
  /** The book under the pointer when one has come down: it opens to the next look, not to this one. */
  let quietId = $state<string | null>(null);

  let section = $state<HTMLElement>();
  const racks: Partial<Record<Shelf, HTMLElement>> = {};
  let slots: Slot[] = [];
  /** A finished book is open in the hand: how much further right its middle is than that of its spine. */
  let lean = 0;

  interface Stand {
    book: Book;
    index: number;
    order?: number;
    /** Kept in the page for the pointer and for its size, without a place on the shelf. */
    isAway?: boolean;
  }
  /**
   * The books of a shelf as they are shown. While one is carried, every shelf has it, and only the one it would go to
   * gives it room. Nothing in the page is taken out or put elsewhere before it is let go: the hand keeps what it holds.
   */
  function stands(shelf: Shelf): Stand[] {
    const own = shelves[shelf];
    if (!held) return own.map((book, index) => ({ book, index }));
    const { book: carried, to } = held;
    const free = to.shelf === shelf ? to.index : Infinity;
    let others = 0;
    const all = own.some(({ id }) => id === carried.id) ? own : [...own, { ...carried, shelf, page: pageOn(carried, shelf) }];
    return all.map((book, index) => {
      if (book.id === carried.id) return { book, index, order: free, isAway: free === Infinity };
      const order = others++;
      return { book, index, order: order < free ? order : order + 1 };
    });
  }
  const isInAir = (book: Book) => flights.some((flight) => flight.book.id === book.id);

  /** How far something is from where it belongs, while it slides there. */
  const sliding = new WeakMap<Element, Animation>();
  function shift(element: Element): { x: number; y: number } {
    if (sliding.get(element)?.playState !== 'running') return { x: 0, y: 0 };
    const { m41: x, m42: y } = new DOMMatrix(getComputedStyle(element).transform);
    return { x, y };
  }
  /** Where a part of a rack is once everything has come to rest, in the window. */
  function rest(element: Element): DOMRect {
    const box = element.getBoundingClientRect();
    const [board, stand] = [element.closest('.board')!, element.closest('.stand')];
    const off = [board, ...(stand ? [stand] : [])].map(shift);
    return new DOMRect(box.x - off.reduce((sum, { x }) => sum + x, 0), box.y - off.reduce((sum, { y }) => sum + y, 0), box.width, box.height);
  }
  const standOf = (book: Book, rack: ParentNode | undefined = section) => rack?.querySelector<HTMLElement>(`[data-book="${CSS.escape(book.id)}"]:not(.away)`);
  const bookIn = (stand: Element) => stand.querySelector<HTMLElement>('.cover, .spine')!;

  /** Measures the places for the held book, from the top left corner of the section. */
  function findSlots() {
    const from = section!.getBoundingClientRect();
    slots = Object.entries(racks).flatMap(([shelf, rack]) => {
      const { paddingLeft, paddingRight, columnGap } = getComputedStyle(rack);
      const box = rest(rack);
      const all = [...rack.querySelectorAll<HTMLElement>('.stand')];
      const own = all.find((stand) => stand.dataset.book === held!.book.id)!;
      const others = all.filter((stand) => stand !== own).sort((a, b) => Number(a.style.order) - Number(b.style.order));
      const wide = (element: HTMLElement) => element.getBoundingClientRect().width;
      return slotsOf(
        {
          shelf: shelf as Shelf,
          left: box.left - from.left + parseFloat(paddingLeft) - (shelf === 'done' ? 0 : lean),
          top: box.top - from.top,
          width: box.width - parseFloat(paddingLeft) - parseFloat(paddingRight),
          gap: parseFloat(columnGap) || 0,
          pitch: own.offsetHeight + parseFloat(getComputedStyle(own).marginBottom)
        },
        others.map(wide),
        { stand: wide(own), book: bookIn(own).offsetWidth }
      );
    });
  }

  /* Whenever books change places, by hand, by key or by undo, the others slide from where they were seen. */
  interface Spot {
    left: number;
    top: number;
    x: number;
    y: number;
  }
  let before = new Map<HTMLElement, Spot>();
  const movable = () => (section ? [...section.querySelectorAll<HTMLElement>('.stand:not(.away, .air)'), ...section.querySelectorAll<HTMLElement>(':is(h2, .board, .how)')] : []);
  const spots = () => new Map(movable().map((element) => [element, { left: element.offsetLeft, top: element.offsetTop, ...shift(element) }]));

  function slide() {
    if (prefersReducedMotion.current) return;
    for (const [element, { left, top }] of spots()) {
      const was = before.get(element);
      if (!was || (was.left === left && was.top === top)) continue;
      const isNextRow = was.top !== top && element.classList.contains('stand');
      sliding.get(element)?.cancel();
      // To another board a book would fly through all the others: it is just there.
      const how = isNextRow ? { opacity: [0, 1] } : { transform: [`translate(${was.left + was.x - left}px, ${was.top + was.y - top}px)`, 'none'] };
      sliding.set(element, element.animate(how, { duration: SLIDE_MS, easing: 'cubic-bezier(0.25, 0.8, 0.3, 1)' }));
    }
  }
  $effect.pre(() => {
    void [shelves, held];
    before = untrack(spots);
  });
  $effect(() => {
    void [shelves, held];
    untrack(() => {
      // Once there was a board for it, it stays until the book is let go: the page does not move under the hand.
      for (const rack of Object.values(racks)) rack.style.minHeight = held ? `${rack.offsetHeight}px` : '';
      slide();
      if (held) findSlots();
      for (const { id, book, isLanding } of flights) {
        const stand = isLanding && standOf(book);
        if (stand) flyers[id]?.aim(rest(bookIn(stand)));
      }
    });
  });

  /** Where the hand is, or let go last. */
  let pointer = { x: 0, y: 0 };

  function carry(down: PointerEvent, book: Book) {
    // Ctrl and a click is the right button of a Mac.
    if (down.ctrlKey) return;
    if (planner.locked) return holdFrom(down, (at) => (menu = { id: book.id, at }));
    const stand = down.currentTarget as HTMLElement;
    const scroller = stand.closest<HTMLElement>('.app');
    const id = ++flown;
    let grip = { x: 0, y: 0 };
    /** From the left edge and the top of the held book to its middle, as it stands on its shelf. */
    let middle = { x: 0, y: 0 };
    let frame = 0;
    let isOut = false;
    let isMoved = false;
    /** One hand at a time: a second finger takes nothing. */
    const isMine = () => held?.id === id;

    const look = () => {
      if (!held || !isMine() || !section) return;
      const { left, top, right } = section.getBoundingClientRect();
      // Well beside the shelves, or out of the window, the book belongs where it was taken from. Above and below them it
      // does not: there the page rolls to the first and the last one.
      const margin = isOut ? 24 : 48;
      isOut = pointer.x < left - margin || pointer.x > right + margin || pointer.y < 0 || pointer.y > innerHeight;
      const to = isOut ? held.from : nearest(slots, pointer.x - grip.x + middle.x - left, pointer.y - grip.y + middle.y - top, held.to);
      if (to && (to.shelf !== held.to.shelf || to.index !== held.to.index)) held = { ...held, to: { shelf: to.shelf, index: to.index } };
    };

    /** Near the edge of the page the shelves come to meet the book. Where it was taken is no edge yet. */
    const edge = { top: 0, bottom: 0 };
    const roll = () => {
      frame = requestAnimationFrame(roll);
      if (!scroller) return;
      const { top, bottom } = scroller.getBoundingClientRect();
      const by = Math.min(0, pointer.y - top - edge.top) + Math.max(0, pointer.y - bottom + edge.bottom);
      const was = scroller.scrollTop;
      if (by) scroller.scrollTop += by / 7;
      if (scroller.scrollTop !== was || was !== rolled) look();
      rolled = scroller.scrollTop;
    };
    let rolled = scroller?.scrollTop ?? 0;

    const letGo = (to: Place | undefined) => {
      cancelAnimationFrame(frame);
      if (!held || !to || !isMine()) return;
      const { from } = held;
      held = null;
      put(book, from, to);
      void land(id);
    };

    dragFrom(down, {
      start: 'hold',
      onstart: () => {
        const shelf = SHELF_ORDER.find((one) => shelves[one].some((other) => other.id === book.id));
        if (!shelf || held) return;
        pointer = { x: down.clientX, y: down.clientY };
        const from = { shelf, index: shelves[shelf].findIndex((other) => other.id === book.id) };
        // Caught while it still glides.
        flights = flights.filter((flight) => flight.book.id !== book.id);
        const box = stand.getBoundingClientRect();
        const shape = bookIn(stand);
        const at = { x: box.left + shape.offsetLeft, y: box.top + shape.offsetTop };
        grip = { x: pointer.x - at.x, y: pointer.y - at.y };
        flights = [...flights, { id, book, shelf, grip, pose: poseOf(stand), scroller, isLanding: false }];
        held = { id, book, from, to: from };
        isArranged = true;
        quietId = null;
        flushSync();
        middle = { x: shape.offsetWidth / 2, y: shape.offsetHeight / 2 };
        lean = flyers[id]!.width() / 2 - middle.x;
        findSlots();
        flyers[id]!.moveTo(at.x, at.y);
        if (scroller) {
          const { top, bottom } = scroller.getBoundingClientRect();
          edge.top = Math.max(0, Math.min(EDGE, pointer.y - top));
          edge.bottom = Math.max(0, Math.min(EDGE, bottom - pointer.y));
        }
        roll();
      },
      onmove: (dx, dy, event) => {
        if (!isMine()) return;
        isMoved ||= Math.hypot(dx, dy) > STILL;
        pointer = { x: event.clientX, y: event.clientY };
        look();
        flyers[id]?.moveTo(pointer.x - grip.x, pointer.y - grip.y);
      },
      ondrop: () => {
        letGo(held?.to);
        if (!isMoved) menu = { id: book.id, at: pointer };
      },
      oncancel: () => letGo(held?.from)
    });
  }

  /** The book goes from the hand to where it stands now, and is seen there when it has arrived. */
  async function land(id: number) {
    flights = flights.map((flight) => (flight.id === id ? { ...flight, isLanding: true } : flight));
    await tick();
    const book = books.find((one) => one.id === flights.find((flight) => flight.id === id)?.book.id);
    const stand = book && standOf(book);
    if (stand) void flyers[id]?.land(book.shelf, rest(bookIn(stand)));
    else landed(id);
  }
  function landed(id: number) {
    flights = flights.filter((flight) => flight.id !== id);
    if (flights.length) return;
    flushSync();
    quietId = document.elementFromPoint(pointer.x, pointer.y)?.closest<HTMLElement>('.stand')?.dataset.book ?? null;
  }
  onDestroy(() => (held = null));

  function put(book: Book, from: Place, to: Place) {
    if (from.shelf === to.shelf && from.index === to.index) return;
    isArranged = true;
    planner.putOnShelf(book.id, to.shelf, to.index);
    said = `${book.title}: ${planner.t.books.shelves[to.shelf]}, ${to.index + 1}`;
  }

  /** From its menu a book comes to the first place of the shelf. */
  function toShelf(book: Book, shelf: Shelf) {
    put(book, { shelf: book.shelf, index: shelves[book.shelf].findIndex(({ id }) => id === book.id) }, { shelf, index: 0 });
  }

  async function byKeys(event: KeyboardEvent, book: Book, from: Place) {
    const at = menuKeyAt(event);
    if (at) {
      event.preventDefault();
      menu = { id: book.id, at };
      return;
    }
    if (!event.altKey || planner.locked) return;
    const to = placeByKey(event.key, from, shelves[from.shelf].length);
    if (!to) return;
    event.preventDefault();
    put(book, from, to);
    await tick();
    racks[to.shelf]?.querySelector<HTMLElement>(`[data-book="${CSS.escape(book.id)}"] button`)?.focus();
  }

  /* ---------- A picture dropped from the computer ---------- */

  let target = $state<string | null>(null);

  function dragOver(event: DragEvent) {
    if (!carriesFiles(event.dataTransfer) || planner.locked) return;
    event.preventDefault();
    target = (event.target as Element).closest<HTMLElement>('[data-book]')?.dataset.book ?? 'new';
  }
  /** Crossing from one book to the next is no leaving. */
  function dragLeave(event: DragEvent) {
    if (!(event.relatedTarget instanceof Node && section?.contains(event.relatedTarget))) target = null;
  }
  async function drop(event: DragEvent) {
    const at = target;
    target = null;
    const picture = pictureIn(event.dataTransfer);
    if (!carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (!at || planner.locked) return;
    if (!picture) return bring([...(event.dataTransfer?.files ?? [])], at);
    try {
      const { id } = await planner.photos.add(picture);
      if (at === 'new') adding = { cover: id };
      else planner.upd('books', at, { cover: id });
    } catch {
      planner.toast({ icon: 'image', title: say('This file is not a picture.') });
    }
  }

  /* ---------- Files of books ---------- */

  const read = useRead();
  let chooser = $state<HTMLInputElement>();
  /** How many are being read right now. */
  let coming = $state(0);

  /** Each file is a book on the shelf; one dropped on a book without a file is that book's. */
  async function bring(files: File[], onto = 'new') {
    coming += files.length;
    for (const file of files) {
      try {
        const taken = await takeFile(planner, file);
        const its = files.length === 1 ? books.find(({ id, file: own }) => id === onto && !own) : undefined;
        const book = its ?? bookFrom(planner, taken);
        if (its) planner.upd('books', its.id, withFile(its, taken));
        else planner.add('books', book, 'first');
        planner.toast({ icon: 'book', title: say('“{title}” is on the shelf', { title: book.title }), action: { label: say('Read'), run: () => read(book.id) } });
      } catch (error) {
        if (!(error instanceof Error && error.name === 'Error')) console.warn('books: a file did not come in', error);
        planner.toast({ icon: 'book', title: file.name, text: problemOf(error) });
      } finally {
        coming--;
      }
    }
  }
  function choose() {
    const files = [...(chooser?.files ?? [])];
    if (chooser) chooser.value = '';
    void bring(files);
  }

  /* ---------- Choose for me ---------- */

  /** The book the draw is passing right now. */
  let passing = $state<string | null>(null);
  let nextPass: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(nextPass));

  /** So many books the draw passes, on a shelf of any length: with the last look it takes under a second. */
  const PASSES = 7;
  /** Runs along the shelf, slower and slower, and opens the book it stops at. */
  function chooseForMe() {
    if (passing) return;
    const shelf = shelves.want;
    const stop = Math.floor(Math.random() * shelf.length);
    const settle = () => {
      passing = null;
      openedId = shelf[stop]!.id;
    };
    const pass = (step: number) => {
      // Counted back from the book it stops at.
      passing = shelf.at((stop - PASSES + step) % shelf.length)!.id;
      nextPass = step < PASSES ? setTimeout(() => pass(step + 1), 40 + step * 14) : setTimeout(settle, 260);
    };
    if (prefersReducedMotion.current) settle();
    else pass(0);
  }
</script>

{#snippet rack(shelf: Shelf, label: string)}
  {@const shown = stands(shelf)}
  <div class={['rack', `r-${shelf}`]} role="list" aria-label={label} {@attach (element) => void (racks[shelf] = element as HTMLElement)}>
    {#each shown as { book, index, order, isAway } (book.id)}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class={['stand', { gap: held?.book.id === book.id && !isAway, away: isAway, air: isInAir(book), quiet: quietId === book.id, picked: passing === book.id, aim: target === book.id }]}
        role="listitem"
        data-book={book.id}
        style:order={isAway ? undefined : order}
        onpointerdown={(event) => carry(event, book)}
        oncontextmenu={(event) => openMenu(event, book)}
        onpointerleave={() => quietId === book.id && (quietId = null)}
        onkeydown={(event) => byKeys(event, book, { shelf, index })}
      >
        {#if shelf === 'done'}
          <Spine {book} {index} onclick={() => open(book)} />
        {:else}
          <Cover {book} width={coverWidth[shelf]} onclick={() => open(book)} />
          {#if shelf === 'now'}<NowReading {book} />{/if}
        {/if}
      </div>
    {/each}
    {#if shown.every(({ isAway }) => isAway)}<div class="none" in:fade={{ duration: prefersReducedMotion.current ? 0 : 160 }}><p>{say('Drag a book here')}</p>{#if shelf === 'now' && !held}{@render choice('on-shelf')}{/if}</div>{/if}
  </div>
{/snippet}

{#snippet choice(kind: string)}
  {#if shelves.want.length > 1}<button type="button" class={kind} onclick={chooseForMe}><Shuffle size={14} />{t.choose}</button>{/if}
{/snippet}

{#snippet upload(kind: string)}
  <button class={kind} disabled={planner.locked || coming > 0} onclick={() => chooser?.click()}><BookUp size={16} />{coming ? say('Reading the file…') : say('Upload a book')}</button>
{/snippet}
<input type="file" accept={BOOK_FILES} multiple hidden bind:this={chooser} onchange={choose} />

<PageHead title={t.title} sub={books.length ? t.sub(shelves.done.length, shelves.want.length, pagesRead(books)) : undefined}>
  {#if books.length}{@render upload('btn ghost2')}<button class="btn" disabled={planner.locked} onclick={() => (adding = {})}><Plus size={16} />{t.add}</button>{/if}
</PageHead>

{#if books.length}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <section class={['card lib big', { carrying: held, quiet: flights.length, arranged: isArranged }]} bind:this={section} bind:clientWidth={width} {@attach pauseOffScreen} ondragover={dragOver} ondragleave={dragLeave} ondrop={drop}>
    <div class={['light', { low: !shelves.now.length }]} style:--lamp={lampAt === null ? '86%' : `${lampAt + 78}px`}></div>
    <h2>{t.open}</h2>
    <div class={['board', { bare: !shelves.now.length }]}>{@render rack('now', t.open)}{#if lampAt !== null}<div class="by" style:left="{lampAt}px"><Lamp /></div>{/if}</div>
    <div class={['sides', { beside: sides !== null }]} style:--want={sides === null ? undefined : `${sides}px`}>
    <div>
    <h2>
      {t.someday(shelves.want.length)}
      <!-- With nothing open it stands where the book would: that is the first thing to do here. -->
      {#if shelves.now.length}{@render choice('on-shelf')}{/if}
    </h2>
    <div class={['board', { bare: !shelves.want.length && (sides === null || !shelves.done.length) }]}>{@render rack('want', t.someday(shelves.want.length))}</div>
    </div>
    <div>
    <h2>{t.read(shelves.done.length)}</h2>
    <div class={['board', { bare: !shelves.done.length && (sides === null || !shelves.want.length) }]}>{#if sides !== null && shelves.done.length}<div class="end"></div>{/if}{@render rack('done', t.read(shelves.done.length))}<Radio /></div>
    </div>
    </div>
    <p class="how">{phone.current ? `${say('Hold a book and carry it to another shelf.')} ${say('Hold it and let go for its menu.')}` : `${say('Drag books between the shelves. Drop your own EPUB, FB2 or PDF here to read it, or a picture on a book to give it a cover.')} ${say('Right-click a book for its menu.')}`}</p>
    {#each flights as { id, book, shelf, grip, pose, scroller } (id)}
      <Carried bind:this={flyers[id]} {book} {shelf} {grip} {pose} {scroller} widths={coverWidth} onlanded={() => landed(id)} />
    {/each}
  </section>
{:else}
  <Empty line={t.empty}>
    {#snippet drawing()}<Radio />{/snippet}
    <button class="btn" disabled={planner.locked} onclick={() => (adding = {})}><Plus size={16} />{planner.t.common.addBook}</button>
    {@render upload('btn ghost2')}
  </Empty>
{/if}

<p class="said" role="status">{said}</p>

{#if opened}<BookModal book={opened} onclose={() => (openedId = null)} />{/if}
{#if menu && menuBook}
  {#key menu}<BookMenu book={menuBook} at={menu.at} onclose={() => (menu = null)} onshelf={toShelf} />{/key}
{/if}
{#if adding}<BookForm cover={adding.cover} onclose={() => (adding = null)} />{/if}

<style>
  /* One rack may have several boards: it is as many rows high as its books need, and every row stands on a board. */
  .board {
    display: flex;
    align-items: flex-end;
    gap: 20px;
    position: relative;
    margin: 0 -4px 26px;
  }
  .board > :global(.plant),
  .board > :global(.lampy) {
    flex: none;
    margin: 0 14px -1px auto;
    z-index: 1;
    pointer-events: none;
  }
  .rack {
    --row: 258px;
    flex: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 0 20px;
    min-width: 0;
    align-content: flex-start;
    position: relative;
    min-height: calc(var(--row) + var(--plank));
    padding: 0 18px;
    perspective: 1100px;
  }
  .rack.r-want {
    --row: 200px;
  }
  .rack.r-done {
    --row: 176px;
    gap: 0 2px;
  }
  /* The boards run behind the books and the lamp, one under every row. */
  .board::before,
  .sides.beside::before {
    content: '';
    position: absolute;
    border-radius: 2px;
    pointer-events: none;
    /* Its upper side is light, the edge that faces us is darker. */
    background: repeating-linear-gradient(
      180deg,
      transparent 0 var(--row),
      var(--board-top, #b5cdd0) var(--row) calc(var(--row) + 4px),
      var(--board, #98b6ba) calc(var(--row) + 4.5px),
      color-mix(in srgb, var(--board, #98b6ba) 80%, var(--board-low, #7f9fa4)) calc(var(--row) + var(--plank) - 2px),
      var(--board-low, #7f9fa4) calc(var(--row) + var(--plank) - 1.5px) calc(var(--row) + var(--plank))
    );
    filter: drop-shadow(0 10px 9px rgb(40 22 6 / 0.24));
  }
  .board::before {
    inset: 0 0 calc(var(--plank) * -1);
  }
  .board:has(.r-now) {
    --row: 258px;
  }
  .board:has(.r-want) {
    --row: 200px;
  }
  .board:has(.r-done) {
    --row: 176px;
  }
  .stand {
    position: relative;
    display: flex;
    align-items: flex-end;
    gap: 20px;
    height: var(--row);
    margin-bottom: var(--plank);
    touch-action: pan-y;
    -webkit-touch-callout: none;
    user-select: none;
  }
  .rack {
    margin-bottom: calc(var(--plank) * -1);
  }
  .stand > :global(*:not(.cover, .spine)) {
    padding-bottom: 10px;
  }
  .lib.big {
    --plank: 16px;
    /* The themes' walls are lit where the lamp stands on Today; here it stands elsewhere. */
    --lamp-there: 0;
    isolation: isolate;
  }
  /* The lamp's light on the wall, and the corners it does not reach. Under everything that stands here. */
  .light {
    --down: 228px;
    --glow: 0.42;
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    background:
      radial-gradient(560px 380px at var(--lamp) var(--down), rgb(255 222 160 / var(--glow)), rgb(255 222 160 / calc(var(--glow) * 0.55)) 28%, rgb(255 222 160 / calc(var(--glow) * 0.18)) 58%, transparent 90%),
      radial-gradient(1100px 760px at var(--lamp) var(--down), transparent 35%, rgb(40 22 6 / 0.07));
    pointer-events: none;
  }
  /* On a dark wall the same light would be fog. */
  :global([data-scheme='dark']) .light {
    --glow: 0.24;
  }
  .light.low {
    --down: 70px;
  }
  .by {
    position: absolute;
    bottom: -1px;
    display: flex;
    transition: left 0.3s cubic-bezier(0.25, 0.8, 0.3, 1);
    pointer-events: none;
  }
  .sides.beside {
    display: grid;
    grid-template-columns: var(--want) 1fr;
    margin: 0 -4px;
  }
  .sides.beside > div {
    min-width: 0;
  }
  .sides.beside .board {
    margin: 0 0 26px;
  }
  .sides.beside h2 {
    margin-inline: 10px;
  }
  .sides h2 {
    min-height: 34px;
  }
  /* One plank from end to end, and a bookend where the finished ones begin. */
  .sides.beside {
    --row: 200px;
    position: relative;
  }
  .sides.beside:has(.board.bare) {
    --row: 84px;
  }
  .sides.beside::before {
    inset: auto 0 calc(26px - var(--plank));
    height: calc(var(--row) + var(--plank));
  }
  .sides.beside .board::before {
    content: none;
  }
  .sides.beside .r-done {
    padding-left: 34px;
  }
  .end {
    position: absolute;
    bottom: 0;
    left: 10px;
    width: 18px;
    height: 78px;
    border-bottom: 3px solid var(--metal, #a98449);
    pointer-events: none;
  }
  .end::before {
    content: '';
    position: absolute;
    right: 0;
    bottom: 0;
    width: 5px;
    height: 100%;
    border-radius: 3px 3px 0 0;
    background: linear-gradient(90deg, color-mix(in srgb, var(--metal, #a98449) 70%, #fff), var(--metal, #a98449));
  }
  /* One board, so one height. */
  .sides.beside .board:not(.bare),
  .sides.beside .board:not(.bare) .rack {
    --row: 200px;
  }
  /* In the shelf's own ink, whatever the theme. */
  .lib :global(.on-shelf) {
    display: inline-flex;
    gap: 8px;
    align-items: center;
    min-height: 34px;
    padding: 0 15px;
    border-radius: 17px;
    background: color-mix(in srgb, currentColor 24%, transparent);
    font: 600 13px var(--sans);
    letter-spacing: 0;
    white-space: nowrap;
    pointer-events: auto;
  }
  @media (hover: hover) {
    .lib :global(.on-shelf:hover) {
      background: color-mix(in srgb, currentColor 34%, transparent);
    }
  }
  /* In the hand, too: a title never changes its size when the book comes down. */
  .lib :global(.front) {
    padding-right: 16px;
  }
  .lib :global(.front b) {
    font-size: clamp(7px, var(--room) / (var(--longest) * 0.68), var(--room) * 0.15) !important;
  }
  .lib :global(.front small) {
    font-size: calc(var(--room) * 0.088) !important;
  }
  .carrying {
    cursor: grabbing;
  }
  .carrying .stand > :global(*) {
    pointer-events: none;
  }
  /* No book answers the pointer while one is in the air, and the one under it afterwards only when it is looked at again. */
  :is(.lib.quiet .stand, .stand.quiet) :global(:is(.cover, .front, .spine, .sp, .cv)) {
    transition: none;
  }
  :is(.lib.quiet .stand, .stand.quiet) :global(:is(.cover, .cover .front, .spine, .spine .sp)) {
    transform: none;
  }
  :is(.lib.quiet .stand, .stand.quiet) :global(.spine) {
    width: var(--w);
  }
  :is(.lib.quiet .stand, .stand.quiet) :global(.spine .cv) {
    opacity: 0;
  }
  /* The place kept free is the book itself, unseen: it has the right size on every shelf. */
  .stand.air > :global(:is(.cover, .spine)) {
    visibility: hidden;
  }
  .stand > :global(:not(.cover, .spine)) {
    transition: opacity 0.16s;
  }
  /* At once: the free place may be elsewhere in the next moment. */
  .stand.air > :global(:not(.cover, .spine)) {
    opacity: 0;
    transition: none;
  }
  .stand.away {
    position: absolute;
    left: 0;
    top: 0;
    visibility: hidden;
  }
  .arranged :global(:is(.spine, .arriving)) {
    animation: none;
  }
  /* The book under a picture comes a little forward. */
  .stand.aim > :global(:is(.cover, .spine)) {
    transform: translateY(-8px);
  }
  /* The app turns every transition into a very short one then, and a hidden book would go part by part. */
  @media (prefers-reduced-motion: reduce) {
    .stand :global(*) {
      transition-property: none !important;
    }
  }
  .none {
    position: absolute;
    inset: 0 0 var(--plank);
    display: flex;
    gap: 16px;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    font-weight: 550;
    opacity: 0.8;
    pointer-events: none;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 14px;
    margin: 20px 6px 0;
    font-size: 19px;
  }
  .how {
    margin: 0 6px;
    font-size: 12.5px;
    opacity: 0.85;
  }
  .said {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  /* A shelf with nothing on it is low; what stands beside reaches over it. */
  .board.bare.bare,
  .board.bare.bare .rack {
    --row: 84px;
  }
  .board.bare > :global(.plant) {
    margin-top: -90px;
  }
  @media (max-width: 767px) {
    .lib.big {
      padding: 4px 14px 24px;
    }
    .rack {
      padding: 0 8px;
      gap: 0 14px;
    }
    .board:has(.r-now),
    .rack.r-now {
      --row: 186px;
    }
    .board:has(.r-want),
    .rack.r-want {
      --row: 146px;
    }
    /* The books need the room. */
    .board > :global(.plant),
    .board > :global(.lampy) {
      display: none;
    }
  }
</style>
