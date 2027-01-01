<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Plus from '@lucide/svelte/icons/plus';
  import { myMoney, worthOf, type AccountNow } from '../../../../life/domain/accounts';
  import { daysBetween } from '../../../../life/domain/dates';
  import { inCoins, rateOf, type RatesKnown } from '../../../../life/domain/rates';
  import { usePlanner } from '../../../../life/planner.svelte';
  import { useSorter } from '../parts/sorter.svelte';
  import { GRID } from '../parts/sorting';
  import { dayAndMonth } from './days';
  import { LOOKS, nameOf } from './kinds';

  let { accounts, on, rates, flow, onopen, onadd }: { /** Those of the day it shows. */ rates: RatesKnown; /** The last day of an earlier month; null is now. */ on: string | null; accounts: AccountNow[]; /** What came and went this month, in the main currency. */ flow: { month: string; in: number; out: number }; onopen: (id: string) => void; onadd: () => void } = $props();

  /** So many stand in a narrow card; a list of one more line is no shorter than the line that hides it. Across the page all do. */
  const AT_FIRST = 5;

  const planner = usePlanner();
  const t = $derived(planner.t.accounts);
  const f = $derived(planner.f);
  const main = $derived(planner.s.currency);
  const { all: everything, onHand, aside } = $derived(myMoney(accounts, main, rates));

  let all = $state(false);
  /** The day something was last written down or counted. Money goes every day: after one without a word the sum says how old it is. */
  const touched = $derived(
    [...planner.s.tx, ...planner.s.moves].reduce<string | null>((last, { date }) => (date <= planner.s.day && (last === null || date > last) ? date : last), null)
  );
  const isStale = $derived(on === null && touched !== null && daysBetween(touched, planner.s.day) > 1);
  /** In the person's own order. One account set aside is a line like the others; only several make a group. */
  const listed = $derived(aside.accounts.length === 1 ? accounts : onHand.accounts);
  const isLong = $derived(listed.length > AT_FIRST + 1);
  const isFolded = $derived(isLong && !all);
  let asideOpened = $state<boolean>();
  /** With nothing at hand what is set aside is all there is to see. */
  const isAsideOpen = $derived(asideOpened ?? !onHand.accounts.length);

  /** By a rate it is never exact: cents only where they are all there is. */
  const about = (worth: number): number => (Math.abs(worth) < 10 ? inCoins(worth, main) : Math.round(worth));
  const sumOf = (sum: number | null): string => (sum === null ? '–' : f.money(sum, main));
  /** All of it: what is set aside is one's own, too, and is named beside the accounts. */
  const sum = $derived(sumOf(everything.sum));
  const namesOf = (some: AccountNow[]): string => some.map(({ account }) => nameOf(account, planner.t)).join(f.comma);
  /** The banks' rates are in the sums and have not been renewed for a week. */
  const isOld = $derived(
    on === null && planner.market !== null && daysBetween(planner.market.date, planner.s.day) > 7 && accounts.some(({ account }) => rateOf(account.currency, main, planner.rates)?.source === 'market')
  );

  let list: HTMLElement;
  /** The order is for now and every month; a month of the past is only looked at. */
  const sorter = useSorter({
    layout: GRID,
    items: () => [...list.querySelectorAll<HTMLElement>('[data-place]')].filter(({ offsetWidth }) => offsetWidth > 0),
    isOn: () => on === null && !planner.locked,
    put: (from, to) => planner.place('accounts', listed[from]!.account.id, listed.filter((_, i) => i !== from)[to]?.account.id ?? null)
  });
</script>

{#snippet rows(some: AccountNow[], isMain = false)}
  {#each some as now, i (now.account.id)}
    {const { icon: Icon, c } = $derived(LOOKS[now.account.kind])}
    {const worth = $derived(now.account.currency === main ? null : worthOf(now, main, rates))}
    <!-- The button inside moves it by keys. -->
    <li
      class={{ later: isMain && isFolded && i >= AT_FIRST, moves: isMain && !on, held: isMain && sorter.held === i }}
      data-place={isMain ? i : undefined}
      style:transform={isMain ? sorter.placeOf(i) : undefined}
      onpointerdown={isMain ? (down) => sorter.carry(down, i) : undefined}
    >
      <button aria-keyshortcuts={isMain ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined} onkeydown={isMain ? (key) => sorter.nudge(key, i) : undefined} onclick={() => onopen(now.account.id)}>
        <i style:--c={c}><Icon size={17} /></i>
        <b>{nameOf(now.account, planner.t)}</b>
        <small>{worth === null ? '' : f.money(about(worth), main)}</small>
        <em class={{ notsaid: now.balance === null }}>{now.balance === null ? (on ? t.fillIn : '–') : f.money(now.balance, now.account.currency)}</em>
      </button>
    </li>
  {/each}
{/snippet}

<section class="card mine" aria-label={t.title}>
  <div class="sum">
    <p>{t.title}{#if on}<small class="on">{dayAndMonth(f, on, planner.s.day)}</small>{/if}</p>
    <div class="tot"><strong style:--letters={sum.length}>{sum}</strong></div>
    {#if flow.in || flow.out}
      <p class="inout">
        {#if flow.in}<b class="in" title={t.income}>+{f.money(inCoins(flow.in, main), main)}</b>{/if}
        {#if flow.out}<b title={planner.t.money.spentIn(flow.month)}>−{f.money(inCoins(flow.out, main), main)}</b>{/if}
        {planner.t.money.forMonth(flow.month)}
      </p>
    {/if}
    {#if isStale}<small>{t.checked(dayAndMonth(f, touched!, planner.s.day))}</small>{/if}
  </div>
  <div class={['list', { sorting: sorter.held !== null }]} bind:this={list}>
    <ul class="accts">{@render rows(listed, true)}</ul>
    {#if isLong}
      <button class="fold" aria-expanded={all} onclick={() => (all = !all)}>{all ? t.fewer : t.more(listed.length - AT_FIRST)}</button>
    {/if}
    {#if aside.accounts.length > 1}
      <button class="aside" aria-expanded={isAsideOpen} onclick={() => (asideOpened = !isAsideOpen)}>
        <b>{t.aside(namesOf(aside.accounts))}</b><em>{sumOf(aside.sum)}</em><ChevronRight size={15} />
      </button>
      {#if isAsideOpen}<ul class="accts">{@render rows(aside.accounts)}</ul>{/if}
    {/if}
    {#if !on}<button class="adder" aria-label={t.add} title={t.add} disabled={planner.locked} onclick={onadd}><Plus size={17} /></button>{/if}
    {#if everything.uncounted.length && !on}<p class="said">{t.noRate(namesOf(everything.uncounted))}</p>{/if}
    {#if isOld}<p class="said">{t.ratesFrom(dayAndMonth(f, planner.market!.date, planner.s.day))}</p>{/if}
  </div>
</section>

<style>
  .mine {
    display: flex;
    flex-direction: column;
  }
  .mine {
    position: relative;
  }
  .on {
    margin-left: 9px;
  }
  .mine em.notsaid {
    font-size: 13px;
    font-weight: 500;
    color: var(--mut);
  }
  .sum small {
    font-size: 12.5px;
    color: var(--mut);
  }
  .moves {
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }
  .sorting li:not(.held) {
    transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .sorting,
  .sorting :global(*) {
    cursor: grabbing !important;
  }
  li.held {
    position: relative;
    z-index: 2;
  }
  .sorting li:not(.held) button {
    background: none;
  }
  /* It passes over the others, and their words must not shine through. */
  li.held button {
    background: var(--card);
    box-shadow: 0 10px 26px -12px rgba(30, 30, 50, 0.34);
  }
  /* The last of the accounts, and quieter than they are. */
  .adder {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    margin: 4px 0 0 -2px;
    border-radius: 50%;
    color: var(--mut);
    transition:
      background 0.2s,
      color 0.2s;
  }
  .adder:not(:disabled):hover {
    background: var(--row2);
    color: var(--ink);
  }
  ul {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
  }
  li,
  li button {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    align-items: center;
  }
  li button {
    column-gap: 12px;
    padding: 8px;
    margin: 0 -8px;
    border-radius: 13px;
    text-align: left;
    transition: background 0.2s;
  }
  li button:hover,
  .aside:hover {
    background: var(--row2);
  }
  i {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 10px;
    color: color-mix(in srgb, var(--c), var(--ink) 18%);
    background: color-mix(in srgb, var(--c), transparent 83%);
  }
  li b,
  .aside b {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  li small {
    font-size: 12.5px;
    color: var(--mut);
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  em {
    font-style: normal;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }
  li em {
    min-width: 82px;
    padding-left: 14px;
  }
  .later {
    display: none;
  }
  .fold {
    align-self: flex-start;
    min-height: 36px;
    padding-left: 44px;
    color: var(--mut);
  }
  .fold:hover {
    color: var(--ink);
  }
  .aside {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    margin: 13px -8px 0;
    padding: 0 8px;
    border-radius: 13px;
    text-align: left;
    position: relative;
    transition: background 0.2s;
  }
  .aside::before {
    content: '';
    position: absolute;
    inset: -7px 8px auto;
    border-top: 1px solid var(--line);
  }
  .aside b {
    flex: 1;
    font-weight: 500;
    color: var(--mut);
  }
  .aside :global(svg) {
    flex: none;
    color: var(--mut);
    transition: rotate 0.25s var(--ez);
  }
  .aside[aria-expanded='true'] :global(svg) {
    rotate: 90deg;
  }
  .said {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    margin-top: 10px;
    font-size: 12.5px;
    color: var(--mut);
  }
  .inout {
    display: flex;
    flex-wrap: wrap;
    gap: 0 8px;
    margin: -6px 0 14px;
    font-size: 13px;
    color: var(--mut);
  }
  .inout b {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--ink);
  }
  .inout .in {
    color: color-mix(in srgb, var(--good), var(--ink) 25%);
  }
  /* Across the page: the sum over the first column, the accounts side by side from the second on. */
  @container money (min-width: 660px) {
    .mine {
      flex-direction: row;
      align-items: center;
      gap: 0;
      padding-block: 16px;
    }
    .sum {
      flex: none;
      align-self: flex-start;
      width: calc((100% + 40px - 30px) / 3 + 15px);
      padding-right: 20px;
    }
    .tot {
      margin: 0;
    }
    .inout {
      margin: 4px 0 0;
    }
    /* Every account in a column of the same width, its amount under its name. */
    .list {
      position: relative;
      flex: 1;
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(136px, 1fr));
      align-items: start;
      gap: 6px 10px;
      min-width: 0;
      margin-left: -10px;
    }
    .accts {
      display: contents;
    }
    .accts li,
    .accts .later {
      display: block;
      grid-column: auto;
      min-width: 0;
    }
    .accts li button {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      align-items: baseline;
      gap: 2px 8px;
      width: 100%;
      margin: 0;
      padding: 8px 10px;
    }
    /* Its kind is a dot of its colour; the picture is in its window. */
    .accts i {
      position: absolute;
      width: 7px;
      height: 7px;
      margin-top: 6px;
      border-radius: 50%;
      background: var(--c);
    }
    .accts i :global(svg) {
      display: none;
    }
    .accts b {
      grid-area: 1 / 1 / auto / span 2;
      padding-left: 14px;
      font-size: 12.5px;
      font-weight: 500;
      color: var(--mut);
    }
    .accts em {
      grid-area: 2 / 1;
      min-width: 0;
      padding: 0;
      font-size: 16px;
      font-weight: 600;
      text-align: left;
    }
    /* In the main money when somebody asks: the large sum has it already. */
    .accts li small {
      grid-area: 2 / 2;
      overflow: hidden;
      font-size: 12px;
      text-align: left;
      text-overflow: ellipsis;
      white-space: nowrap;
      opacity: 0;
      transition: opacity 0.2s;
    }
    .accts button:hover small,
    :global(:where(html:not([data-input="pointer"]))) .accts button:focus-visible small {
      opacity: 1;
    }
    .aside {
      display: grid;
      grid-template-columns: auto auto;
      justify-content: start;
      align-items: center;
      gap: 2px 6px;
      min-width: 0;
      margin: 0;
      padding: 8px 10px;
    }
    .aside::before {
      display: none;
    }
    .aside b {
      grid-column: 1 / -1;
      font-size: 12.5px;
    }
    .aside em {
      text-align: left;
      font-size: 16px;
      font-weight: 600;
    }
    .fold {
      display: none;
    }
    .adder {
      align-self: center;
      margin: 0;
    }
    .said {
      grid-column: 1 / -1;
      margin: 0 0 0 10px;
    }
  }
  /* Two columns below: half of it is for the sum. */
  @container money (min-width: 660px) and (max-width: 1009.9px) {
    .sum {
      width: auto;
      padding-right: 34px;
    }
  }
  @media (max-width: 767px) {
    /* What it is worth stands under the amount: beside it a name would have no room. */
    li button {
      grid-template-columns: auto minmax(0, 1fr) auto;
      min-height: 52px;
    }
    li i,
    li b {
      grid-row: span 2;
    }
    li em {
      grid-area: 1 / 3;
    }
    li small {
      grid-area: 2 / 3;
    }
    li small:empty {
      display: none;
    }
    li:has(small:empty) em {
      grid-row: span 2;
    }
    li em {
      min-width: 0;
      padding: 0;
    }
    .tot {
      row-gap: 0;
    }
    .fold {
      min-height: 44px;
    }
  }
</style>
