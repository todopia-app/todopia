<script lang="ts">
  import { untrack } from 'svelte';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import { t, tn } from '../../../core/i18n';
  import { MOST_FOUND } from '../../../life/reading/search';
  import type { Reading } from './reading.svelte';

  /** Search in the whole book. `ongo`: a place was chosen. */
  let { reading, ongo }: { reading: Reading; ongo: () => void } = $props();

  const WAIT_MS = 250;
  // What was looked for before is still here.
  let typed = $state(untrack(() => reading.query));
  let waiting: ReturnType<typeof setTimeout> | undefined;
  function look(now = false) {
    clearTimeout(waiting);
    waiting = setTimeout(() => void reading.find(typed), now ? 0 : WAIT_MS);
  }
  function clear() {
    typed = '';
    look(true);
  }
  const count = $derived(reading.found.length);
</script>

<div class="find">
  <label>
    <Search size={17} />
    <input {@attach (field) => field.focus()} type="text" enterkeyhint="search" autocomplete="off" spellcheck="false" placeholder={t('Search in the book')} aria-label={t('Search in the book')} bind:value={typed} oninput={() => look()} onkeydown={(event) => event.key === 'Enter' && look(true)} />
    {#if typed}<button type="button" class="rd-icon" aria-label={t('Clear')} onclick={clear}><X size={16} /></button>{/if}
  </label>
  <p role="status">
    {#if reading.isSearching && !count}{t('Searching…')}
    {:else if count}{count >= MOST_FOUND ? t('More than {n} places', { n: MOST_FOUND }) : tn(count, '{n} place', '{n} places')}
    {:else if reading.query.trim()}{t('Nothing found')}{/if}
  </p>
  <ul>
    {#each reading.found as one, i (i)}
      <li>
        <button
          type="button"
          aria-current={reading.looked === i || undefined}
          onclick={() => {
            reading.look(i);
            ongo();
          }}
        >
          <span>{one.before}<mark>{one.match}</mark>{one.after}</span>
          <small>{reading.pageOf(one.s, one.inside)}</small>
        </button>
      </li>
    {/each}
  </ul>
</div>

<style>
  .find {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 6px;
    min-height: 0;
  }
  label {
    display: flex;
    gap: 10px;
    align-items: center;
    height: 42px;
    padding: 0 4px 0 13px;
    border-radius: 13px;
    background: var(--soft);
    color: var(--mut);
  }
  input {
    flex: 1;
    min-width: 0;
    height: 100%;
    border: 0;
    background: none;
    color: var(--ink);
    font: inherit;
    font-size: 16px;
  }
  input,
  input:focus-visible {
    outline: none !important;
  }
  label .rd-icon {
    width: 32px;
    height: 32px;
  }
  p {
    min-height: 1.5em;
    margin: 4px 4px 0;
    color: var(--mut);
    font-size: 13px;
  }
  ul {
    flex: 1;
    min-height: 0;
    /* To the panel's edge: the scrollbar runs beside the page numbers, not over them. */
    margin: 0 -18px 0 -8px;
    padding: 0 10px 0 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    list-style: none;
  }
  li + li {
    border-top: 1px solid var(--line);
  }
  li button {
    display: flex;
    gap: 12px;
    align-items: baseline;
    width: 100%;
    padding: 11px 8px;
    border: 0;
    border-radius: 10px;
    background: none;
    color: var(--mut);
    font: inherit;
    line-height: 1.45;
    text-align: start;
    cursor: var(--cursor-hand);
  }
  li span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
    font-family: var(--book-font);
  }
  mark {
    background: none;
    color: var(--ink);
    font-weight: 700;
  }
  small {
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  [aria-current] {
    background: var(--soft);
  }
  @media (hover: hover) {
    li button:hover {
      background: var(--soft);
    }
  }
</style>
