<script lang="ts" module>
  import { createPhotosClient, type PhotosClient } from "../../sync/photos";

  /** The app's one photos client, made when the picker first opens (the shell never carries it). */
  let shared: PhotosClient | undefined;

  /** The download trigger's one retry after a failure that may pass (A22). */
  const RETRY_MS = 30_000;

  /** Fire and forget (A22): the trigger after `task.setCover` ran; one retry after 30 s on a network or upstream failure. */
  function trigger(client: PhotosClient, photo: { id: string; downloadLocation: string }, retry = true) {
    void client.use(photo).then((r) => {
      if (!r.ok && retry && (r.error === "network" || r.error === "upstream")) setTimeout(() => trigger(client, photo, false), RETRY_MS);
    });
  }
</script>

<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import type { Placement } from "@floating-ui/dom";
  import { t, tx } from "../../core/i18n";
  import { CoverSource, TaskCoverSchema } from "../../core/pb/todopia/sync/v1/entities_pb";
  import type { Commands } from "../../commands";
  import { ownCover, RENDITION_WIDTH, unsplashRendition } from "../../model/cover";
  import { unsplashCredit, UTM } from "../../model/cover-credit";
  import { coverQuery } from "../../model/cover-query";
  import type { List, Task } from "../../sync";
  import type { Photo, PhotoError } from "../../sync/photos";
  import { Icon, Popover } from "../../ui";

  // The cover picker (task cover spec §5.1, §8.2, A16–A22, A31): a non-modal popover the task editor opens
  // at its top. For a task it opens on its title (read once, `coverQuery`), selected, searched at once; a title
  // that finds nothing, and no typing since, loads the editorial grid under a quiet line saying so. A list, and a
  // task whose title is empty or one character, open on the editorial grid (the server answers the empty query).
  // Typing searches 400 ms after the last key with 2+ characters, or at `Enter`; a newer search aborts the older one and
  // a stale answer is dropped. The next page loads when the grid's end scrolls into view, three pages at
  // most (the server accepts no more). A tile paints the photo's colour, then its 200 px rendition; its
  // credit shows on hover / focus. A click or `Enter` on a tile runs `task.setCover` or `list.setCover` by its target (focal point 50 / 50)
  // and then, without waiting, the download trigger; the picker stays open on the chosen tile (marked).
  // "Remove cover" in the header runs `task.removeCover` / `list.removeCover`, while it is available. `Esc` closes the picker only (never the editor
  // around it), as does a press outside. A search is not user data: it may fail, and the picker says why.
  let {
    target,
    commands,
    photos,
    anchor,
    open,
    placement = "left-start",
    onclose,
  }: {
    /** What the cover is for: a task, or a list (its row anchors the picker, list covers spec §4.4). */
    target: { kind: "task"; task: Task } | { kind: "list"; list: List };
    commands: Commands;
    /** The proxy's client; the app's shared one when absent (tests pass a fake). */
    photos?: PhotosClient;
    anchor: HTMLElement | null;
    open: boolean;
    placement?: Placement;
    onclose: () => void;
  } = $props();

  /** Typing searches this long after the last key (A21: the hourly quota). */
  const DEBOUNCE_MS = 400;
  /** The server serves pages 1–3 only. */
  const MAX_PAGES = 3;
  const COLUMNS = 3;
  const BUSY = t("Photo search is busy, try again in a minute");
  const FAILED = t("Photo search failed");
  const MESSAGES: Record<PhotoError, string> = {
    not_configured: t("Photo search is not set up"),
    unavailable: BUSY,
    rate_limited: BUSY,
    network: t("Photo search needs a connection"),
    upstream: FAILED,
    unauthenticated: FAILED,
    bad_request: FAILED,
  };

  // svelte-ignore state_referenced_locally
  const client = photos ?? (shared ??= createPhotosClient());

  /** What the field opens with: a task's title as a query, read once ("" for a list or a title not worth a search). */
  // svelte-ignore state_referenced_locally
  const initial = target.kind === "task" ? coverQuery(target.task.title) : "";
  let query = $state(initial);
  /** The query the grid shows (trimmed), and its pages; `undefined` until the first answer lands. */
  let shown = $state<string>();
  /** The title the first search found nothing for, while the editorial grid that came instead shows. */
  let missed = $state<string>();
  let results = $state.raw<Photo[]>([]);
  let page = $state(0);
  let pages = $state(0);
  let loading = $state(false);
  let error = $state<PhotoError>();
  /** The tile that holds the grid's one tab stop. */
  let active = $state(0);
  let input = $state<HTMLInputElement>();
  let scroller = $state<HTMLElement>();
  let sentinel = $state<HTMLElement>();
  let grid = $state<HTMLElement>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;
  let seq = 0;
  /** The person typed: the title's search no longer falls back to the editorial grid (it would be a wasted request). */
  let typed = false;

  /** `auto`: the open's search of the title; an empty answer loads the editorial grid instead, once. */
  function search(q: string, p = 1, auto = false) {
    if (p === 1) {
      clearTimeout(timer); // a page load leaves a typed search pending
      missed = undefined;
    }
    controller?.abort();
    const c = (controller = new AbortController());
    const n = ++seq;
    loading = true;
    if (p === 1) error = undefined;
    void client.search(q, p, c.signal).then((r) => {
      if (n !== seq) return; // a newer search (or page) answered for this one
      if (auto && !typed && r.ok && r.value.photos.length === 0) {
        search("");
        missed = q;
        return;
      }
      controller = undefined;
      loading = false;
      if (!r.ok) {
        error = typeof navigator !== "undefined" && !navigator.onLine ? "network" : r.error;
        if (p === 1) results = [];
        return;
      }
      if (p === 1) {
        results = r.value.photos;
        active = 0;
        scroller?.scrollTo({ top: 0 });
      } else {
        const have = new Set(results.map((x) => x.id));
        results = [...results, ...r.value.photos.filter((x) => !have.has(x.id))];
      }
      shown = q;
      page = p;
      pages = Math.min(r.value.totalPages, MAX_PAGES);
    });
  }

  /** The first search at open (the title, or the editorial grid); focus goes to the search field with its text selected (the editor's own focus came first). */
  $effect(() => {
    search(initial, 1, initial !== "");
    queueMicrotask(() => {
      input?.focus({ preventScroll: true });
      input?.select();
    });
    return () => {
      clearTimeout(timer);
      controller?.abort();
      seq++;
    };
  });

  /** Focuses the search field again (a second "Set cover…" while the picker is open). */
  export function focus() {
    input?.focus({ preventScroll: true });
  }

  /** A search worth sending: the editorial (empty) or 2+ characters, and not the grid's own unless it failed. */
  const wanted = (q: string) => q.length !== 1 && (q !== shown || error !== undefined);

  function onInput(e: Event & { currentTarget: HTMLInputElement }) {
    query = e.currentTarget.value;
    typed = true;
    clearTimeout(timer);
    const q = query.trim();
    if (q !== missed) missed = undefined;
    if (wanted(q)) timer = setTimeout(() => search(q), DEBOUNCE_MS);
    else if (q === shown && loading) {
      // Back to the grid's own query while another one is on its way: that answer must not replace it.
      controller?.abort();
      seq++;
      loading = false;
    }
  }

  function onSearchKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      const q = query.trim();
      if (q.length !== 1) search(q);
    } else if (e.key === "ArrowDown" && results.length > 0) {
      e.preventDefault();
      focusTile(active);
    }
  }

  // The next page when the grid's end comes into view; a fresh observer after every page, so an end
  // still in view asks again.
  $effect(() => {
    const root = scroller;
    const end = sentinel;
    if (!root || !end || loading || error !== undefined || page >= pages) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && search(shown ?? "", page + 1), { root, rootMargin: "0px 0px 96px 0px" });
    io.observe(end);
    return () => io.disconnect();
  });

  function focusTile(i: number) {
    active = i;
    grid?.querySelectorAll<HTMLElement>("button.tile")[i]?.focus();
  }

  // The grid is a list of buttons walked by the arrow keys (spec §8.2): left / right by one, up / down by
  // a row, Home / End; up from the first row goes back to the search field.
  function onGridKeydown(e: KeyboardEvent) {
    if (!(e.target instanceof HTMLElement) || !e.target.matches("button.tile")) return;
    const last = results.length - 1;
    const steps: Record<string, number> = { ArrowLeft: active - 1, ArrowRight: active + 1, ArrowUp: active - COLUMNS, ArrowDown: active + COLUMNS, Home: 0, End: last };
    const to = steps[e.key];
    if (to === undefined) return;
    e.preventDefault();
    if (to < 0 && e.key === "ArrowUp") input?.focus();
    else focusTile(Math.max(0, Math.min(last, to)));
  }

  function choose(p: Photo) {
    const cover = create(TaskCoverSchema, {
      source: CoverSource.UNSPLASH,
      ref: p.raw,
      color: p.color,
      focusX: 50,
      focusY: 50,
      photoId: p.id,
      authorName: p.authorName,
      authorUsername: p.authorUsername,
    });
    const ran = target.kind === "task" ? commands.run("task.setCover", { id: target.task.id, cover }) : commands.run("list.setCover", { id: target.list.id, cover });
    if (ran === "ran") trigger(client, p);
  }

  // `Esc` is the picker's: it never reaches the editor's popover or dialog (which would close too). The
  // content is focusable (`tabindex="-1"`, filling the popover), so a press on a blank spot of it, or a
  // tile in Safari (which does not focus a pressed button), puts focus here, inside this handler.
  function onKeydown(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    onclose();
  }

  /** The button goes with the cover: focus moves to the field first, so it stays in the picker. */
  function remove() {
    input?.focus();
    if (target.kind === "task") commands.run("task.removeCover", { id: target.task.id });
    else commands.run("list.removeCover", { id: target.list.id });
  }

  const current = $derived(target.kind === "task" ? ownCover(target.task) : target.list.cover);
  const chosen = $derived(current?.source === CoverSource.UNSPLASH ? current.photoId : undefined);
  // Under the command's own rule: a task shows Remove while a cover is shown (own or its list's), a list while it has one.
  const removable = $derived(target.kind === "task" ? commands.available("task.removeCover", { id: target.task.id }) : commands.available("list.removeCover", { id: target.list.id }));
</script>

<Popover {anchor} {open} label={t("Cover photo")} {placement} onclose={() => onclose()}>
  <div class="picker" role="presentation" tabindex="-1" onkeydown={onKeydown}>
    <div class="head">
      <span class="tab">Unsplash</span>
      {#if removable}
        <button type="button" class="remove" onclick={remove}>{t("Remove cover")}</button>
      {/if}
    </div>
    <label class="search">
      <Icon name="search" size={16} />
      <input
        bind:this={input}
        type="search"
        value={query}
        placeholder={t("Search photos")}
        aria-label={t("Search photos")}
        autocomplete="off"
        spellcheck="false"
        oninput={onInput}
        onkeydown={onSearchKeydown}
      />
    </label>
    <div bind:this={scroller} class="results" role="presentation" onkeydown={onGridKeydown}>
      {#if missed !== undefined && error === undefined}
        <p class="note missed" role="status">{t("Nothing found for “{query}”", { query: missed })}</p>
      {/if}
      {#if results.length > 0}
        <ul bind:this={grid} class="grid" aria-label={t("Photos")} aria-busy={loading}>
          {#each results as p, i (p.id)}
            {@const credit = unsplashCredit(p)}
            {@const stop = i === active ? 0 : -1}
            <li class="cell">
              <button
                type="button"
                class="tile"
                tabindex={stop}
                aria-label={`${t("Photo by {name}", { name: p.authorName })}${p.alt ? `: ${p.alt}` : ""}`}
                aria-pressed={chosen === p.id}
                style:background-color={p.color}
                onfocus={() => (active = i)}
                onclick={() => choose(p)}
              >
                <img src={unsplashRendition(p.raw, RENDITION_WIDTH.tile)} alt="" loading="lazy" decoding="async" draggable="false" />
              </button>
              <p class="credit">
                {#each tx("Photo by {name} on {site}") as piece, k (k)}{#if typeof piece === "string"}{piece}{:else if piece.slot === "name"}<a href={credit.profile} target="_blank" rel="noopener noreferrer" tabindex={stop}>{credit.name}</a>{:else}<a href={credit.unsplash} target="_blank" rel="noopener noreferrer" tabindex={stop}>Unsplash</a>{/if}{/each}
              </p>
            </li>
          {/each}
        </ul>
        <div bind:this={sentinel} class="end" aria-hidden="true"></div>
      {/if}
      {#if error !== undefined}
        <p class="note" role="alert">{MESSAGES[error]}</p>
      {:else if loading}
        <p class="note" role="status">{t("Loading…")}</p>
      {:else if results.length === 0}
        <p class="note" role="status">{!shown ? t("No photos") : t("No photos for “{query}”", { query: shown })}</p>
      {/if}
    </div>
    <a class="foot" href={`https://unsplash.com/?${UTM}`} target="_blank" rel="noopener noreferrer">{t("Photos from Unsplash")}</a>
  </div>
</Popover>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    box-sizing: border-box;
    width: min(22.5rem, calc(100vw - 1rem));
    padding: var(--space-3);
    outline: none;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-height: 1.75rem;
  }
  .tab {
    padding: 0.1875rem var(--space-3);
    border-radius: var(--radius-control);
    background: var(--primary);
    color: var(--primary-foreground);
    font-size: var(--text-13);
  }
  .remove {
    height: 1.75rem;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
  }
  @media (hover: hover) and (pointer: fine) {
    .remove:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  .search {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 2.125rem;
    padding: 0 var(--space-3);
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--foreground) 4%, transparent);
    color: var(--muted-foreground);
  }
  /* Focus: the soft fill of every text field (`ui/TextInput`). */
  .search:focus-within {
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
  }
  .search input {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-13);
  }
  .search input::-webkit-search-cancel-button {
    display: none;
  }
  .results {
    max-height: min(18rem, 50vh);
    margin: 0 calc(-1 * var(--space-1));
    padding: var(--space-1);
    overflow-y: auto;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.375rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .grid[aria-busy="true"] {
    opacity: 0.6;
  }
  .cell {
    position: relative;
  }
  .tile {
    display: block;
    width: 100%;
    aspect-ratio: 3 / 2;
    padding: 0;
    overflow: hidden;
    border: 0;
    border-radius: 0.5rem;
    cursor: var(--cursor-hand);
  }
  .tile img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  /* The chosen tile keeps its outline while it holds focus after a click (the global pointer rule drops focus rings). */
  .tile:focus-visible,
  .tile[aria-pressed="true"],
  .tile[aria-pressed="true"]:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  /* The credit (A18) on the hovered or focused tile, over a dark fade at its bottom. */
  .credit {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    margin: 0;
    padding: 0.625rem 0.375rem 0.1875rem;
    overflow: hidden;
    border-radius: 0 0 0.5rem 0.5rem;
    background: linear-gradient(transparent, rgb(0 0 0 / 0.6));
    color: #fff;
    font-size: var(--text-13);
    line-height: 1.3;
    text-overflow: ellipsis;
    white-space: nowrap;
    opacity: 0;
    pointer-events: none;
  }
  .cell:hover .credit,
  .cell:focus-within .credit {
    opacity: 1;
  }
  /* Only the links take presses: the rest of the credit's box picks the photo under it. */
  .cell:hover .credit a,
  .cell:focus-within .credit a {
    pointer-events: auto;
  }
  .credit a {
    color: inherit;
  }
  .end {
    height: 1px;
  }
  .note {
    margin: 0;
    padding: var(--space-3) var(--space-1);
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  /* The quiet line over the editorial grid that came for a title with no photos. */
  .missed {
    padding: 0 var(--space-1) var(--space-2);
    overflow-wrap: anywhere;
  }
  .foot {
    align-self: flex-start;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
</style>
