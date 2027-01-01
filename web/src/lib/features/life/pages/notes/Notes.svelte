<script lang="ts">
  import Pin from '@lucide/svelte/icons/pin';
  import Plus from '@lucide/svelte/icons/plus';
  import Search from '@lucide/svelte/icons/search';
  import { usePlanner } from '../../../../life/planner.svelte';
  import { useNow } from '../../ui/now.svelte';
  import PageHead from '../../ui/PageHead.svelte';
  import Empty from '../parts/Empty.svelte';
  import Polaroid from '../parts/Polaroid.svelte';
  import NoteText from './NoteText.svelte';
  import { agoIn, findNotes, type NoteFilter } from './search';

  // todopia's notes of every list as cards (ADR 0102); one opens in todopia's own editor, over the page.
  const planner = usePlanner();
  const { plan } = planner;
  const t = $derived(planner.t.notes);
  const common = $derived(planner.t.common);
  const now = useNow();
  const { notes, noteLists: lists } = $derived(plan);

  let query = $state('');
  let picked = $state.raw<NoteFilter>({ kind: 'all' });
  /** The last note of a list can go while the list is picked. */
  const filter = $derived.by((): NoteFilter => {
    const now = picked;
    return now.kind !== 'list' || lists.some(({ id }) => id === now.list) ? now : { kind: 'all' };
  });
  const found = $derived(findNotes(notes, filter, query));

  const FILTERS = $derived<{ filter: NoteFilter; name: string; c?: string }[]>([
    { filter: { kind: 'all' }, name: t.all },
    { filter: { kind: 'pinned' }, name: t.pinned },
    ...lists.map(({ id, name, c }) => ({ filter: { kind: 'list' as const, list: id }, name, c }))
  ]);
  const keyOf = (one: NoteFilter): string => (one.kind === 'list' ? one.list : one.kind);

  const write = () => plan.newNote(filter.kind === 'list' ? filter.list : undefined);
  /** The first cards rise one after another; the hundredth does not wait for them. */
  const RISING = 12;
</script>

<PageHead eyebrow={planner.t.places.notes} title={t.title} sub={t.sub}>
  {#if notes.length}<button class="btn" disabled={planner.locked} onclick={write}><Plus size={16} />{t.add}</button>{/if}
</PageHead>

{#if notes.length}
  <div class="nf">
    <label>
      <Search size={15} />
      <input
        type="search"
        placeholder={t.search}
        aria-label={t.search}
        bind:value={query}
      />
    </label>
    {#each FILTERS as { filter: one, name, c } (keyOf(one))}
      <button class={{ on: keyOf(filter) === keyOf(one) }} aria-pressed={keyOf(filter) === keyOf(one)} onclick={() => (picked = one)}>{#if c}<i style:background={c}></i>{/if}{name}</button>
    {/each}
  </div>
  <div class="notes">
    {#each found as note, i (note.id)}
      <article class="card note" style:--c={note.list.c} style:animation-delay="{Math.min(i, RISING) * 45}ms">
        <small>
          <i></i><em>{note.list.name}</em> · {agoIn(t, note.at, now.current.getTime())}
          <button class={{ on: note.pinned }} disabled={planner.locked} aria-label={t.pin(note.title || common.untitled)} aria-pressed={note.pinned} onclick={() => plan.pinNote(note.id)}><Pin size={13} /></button>
        </small>
        <h3><button class="opener" onclick={() => plan.openNote(note.id)}>{note.title || common.untitled}</button></h3>
        <NoteText text={note.text} />
      </article>
    {:else}
      <p class="empty">{query.trim() ? t.notFound : t.noneHere}</p>
    {/each}
  </div>
{:else}
  <Empty line={t.empty}>
    {#snippet drawing()}<Polaroid art="desk" tilt={3} />{/snippet}
    <button class="btn" disabled={planner.locked} onclick={write}><Plus size={16} />{t.write}</button>
  </Empty>
{/if}

<style>
  .note small em {
    color: color-mix(in srgb, var(--c), var(--ink) 45%);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .note small button {
    flex: none;
  }
  /* The whole card opens the note, and a screen reader still hears one button. */
  .opener {
    text-align: left;
    overflow-wrap: anywhere;
  }
  .opener::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 20px;
  }
  .opener:focus-visible {
    outline: none;
  }
  :global(:where(html:not([data-input="pointer"]))) .opener:focus-visible::after {
    outline: 2px solid var(--accent-ink);
    outline-offset: 2px;
  }
  .note small button {
    position: relative;
    z-index: 1;
  }
  input[type='search'] {
    appearance: none;
  }
  @media (max-width: 767px) {
    .nf label {
      width: 100%;
      margin: 0 0 4px;
    }
    .nf label :global(svg) {
      top: 14px;
    }
    .note small button::after {
      content: '';
      position: absolute;
      inset: -9px;
    }
    .note small button {
      opacity: 0.6;
    }
  }
</style>
