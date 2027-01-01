<script lang="ts">
  import Search from '@lucide/svelte/icons/search';
  import { onMount } from 'svelte';
  import type { EmojiFinder } from '../../../life/emoji';
  import { usePlanner } from '../../../life/planner.svelte';

  interface Props {
    value: string;
    /** What people take most; it stands first. */
    usual: readonly string[];
    /** Undefined until they are here: until then there are only the usual ones. */
    finder: EmojiFinder | undefined;
    label: string;
    onpick: (emoji: string) => void;
  }
  /** Every emoji, found by its words in the person's language. Arrows go through them, Enter in the search takes the first. */
  let { value, usual, finder, label, onpick }: Props = $props();

  const COLUMNS = 8;
  const ROW = 42;
  /** One of each group, for the way there, in Unicode's order. */
  const SIGNS = ['😀', '👋', '🐶', '🍎', '🚗', '⚽', '💡', '🔣', '🏁'];

  const t = $derived(usePlanner().t);
  const groups = $derived(finder?.groups ?? []);
  let query = $state('');
  /** Nearly two thousand: they come after the window is on screen. */
  let isWhole = $state(false);
  onMount(() => {
    const later = setTimeout(() => (isWhole = true), 120);
    return () => clearTimeout(later);
  });

  const found = $derived(query.trim() && finder ? finder.find(query) : null);
  const sections = $derived<{ id: string; emoji: readonly string[] }[]>(found ? [{ id: 'found', emoji: found }] : [{ id: 'usual', emoji: usual }, ...(isWhole ? groups : [])]);
  /** The one place the Tab key stops at. */
  let at = $state('usual:0');
  const stop = $derived(sections.some(({ id, emoji }) => emoji.some((_, i) => at === `${id}:${i}`)) ? at : `${sections[0]!.id}:0`);

  let list: HTMLElement;
  let passed = $state(-1);
  function look() {
    if (found) return;
    const top = list.scrollTop + 8;
    passed = groups.findLastIndex(({ id }) => (list.querySelector<HTMLElement>(`[data-group="${id}"]`)?.offsetTop ?? Infinity) <= top);
  }
  function goTo(id: string) {
    query = '';
    isWhole = true;
    requestAnimationFrame(() => list.scrollTo({ top: list.querySelector<HTMLElement>(`[data-group="${id}"]`)?.offsetTop ?? 0 }));
  }
  function walk(event: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[event.key];
    if (!step) return;
    event.preventDefault();
    const all = [...list.querySelectorAll('button')];
    const next = all[all.indexOf(event.target as HTMLButtonElement) + step];
    next?.focus();
    next?.scrollIntoView({ block: 'nearest' });
  }
  function onsearch(event: KeyboardEvent) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      list.querySelector('button')?.focus();
    }
    // The form around it is not finished yet.
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (found?.[0]) onpick(found[0]);
  }
  $effect(() => {
    void query;
    list.scrollTop = 0;
  });
</script>

<div class="emoji" role="group" aria-label={label}>
  <search>
    <Search size={15} />
    <input placeholder={t.money.findPicture} aria-label={t.money.findPicture} enterkeyhint="search" autocomplete="off" disabled={!finder} bind:value={query} onkeydown={onsearch} />
  </search>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="list" bind:this={list} onscroll={look} onkeydown={walk}>
    {#each sections as { id, emoji } (id)}
      <div class="some" data-group={id} style:contain-intrinsic-height="auto {Math.ceil(emoji.length / COLUMNS) * ROW}px">
        {#each emoji as one, i (one)}
          <button type="button" class={{ on: one === value }} aria-pressed={one === value} title={finder?.titleOf(one)} tabindex={stop === `${id}:${i}` ? 0 : -1} onfocus={() => (at = `${id}:${i}`)} onclick={() => onpick(one)}>{one}</button>
        {/each}
      </div>
    {/each}
    {#if found && !found.length}<p>{t.money.notFound}</p>{/if}
  </div>
  <div class="ways">
    {#each groups as { id, name }, i (id)}
      <button type="button" class={{ on: !found && passed === i }} aria-label={name} title={name} onclick={() => goTo(id)}>{SIGNS[i]}</button>
    {/each}
  </div>
</div>

<style>
  .emoji {
    border-radius: 16px;
    background: var(--row2);
    overflow: hidden;
  }
  search {
    display: flex;
    align-items: center;
    gap: 9px;
    min-height: 42px;
    padding: 0 14px;
    color: var(--mut);
  }
  search :global(svg) {
    flex: none;
  }
  input {
    flex: 1;
    min-width: 0;
    margin-left: -4px;
    padding: 6px 4px !important;
    line-height: 1.4;
    border: 0 !important;
    background: none !important;
    box-shadow: none !important;
    font-size: 14px;
    color: var(--ink);
  }
  .list {
    position: relative;
    height: 176px;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 8px;
    scrollbar-width: thin;
  }
  .some {
    display: grid;
    grid-template-columns: repeat(8, 1fr);
    padding-bottom: 10px;
    content-visibility: auto;
  }
  .list button {
    display: grid;
    place-items: center;
    height: 42px;
    border-radius: 12px;
    font-size: 22px;
    line-height: 1;
  }
  .list button:hover {
    background: color-mix(in srgb, var(--ink), transparent 93%);
  }
  .list .on {
    background: color-mix(in srgb, var(--accent-ink), transparent 82%);
  }
  :global(:where(html:not([data-input="pointer"]))) .list button:focus-visible {
    outline: 2px solid var(--accent-ink);
    outline-offset: -2px;
  }
  p {
    padding: 14px 6px;
    font-size: 13px;
    color: var(--mut);
  }
  .ways {
    display: flex;
    min-height: 38px;
    padding: 3px 8px;
    border-top: 1px solid var(--line);
  }
  .ways button {
    flex: 1;
    height: 32px;
    font-size: 15px;
    filter: grayscale(1);
    opacity: 0.5;
    transition: opacity 0.15s;
  }
  .ways button:hover,
  .ways .on {
    filter: none;
    opacity: 1;
  }
  @media (max-width: 767px) {
    input {
      font-size: 16px;
    }
    .ways button {
      height: 40px;
    }
  }
</style>
