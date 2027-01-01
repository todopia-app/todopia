<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import { parseDay } from '../../../../life/domain/dates';
  import { categoryName, spendName } from '../../../../life/domain/originals';
  import type { Spend } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import { pale } from '../parts/colour';
  import { NO_CATEGORY } from './budget';
  import { findLines, type Findable } from './find';
  import { nameOf } from './kinds';
  import QuickLine from './QuickLine.svelte';

  /** `month` is `2027-01`. `tx`: with what the accounts' checks found missing; those lines go with their check, not from here. */
  let { tx, month, day, isNow, onback, onopen }: { onopen: (line: Pick<Line, 'id' | 'kind'>) => void; tx: Spend[]; month: string; day: number | null; isNow: boolean; onback: () => void } = $props();

  /** As many as fill the card beside the month; the line to write in takes the place of one. */
  const atFirst = $derived(isNow ? 9.2 : 10.2);
  /** A day's own line beside an expense's. */
  const HEAD = 0.55;

  interface Line extends Findable {
    id: string;
    key: 'tx' | 'moves' | null;
    date: string;
    at: number;
    name: string;
    icon: string;
    c: string;
    amount: string;
    kind: 'spend' | 'income' | 'transfer';
    /** What it took, in the main currency. */
    spent: number;
  }

  const planner = usePlanner();
  const t = $derived(planner.t.money);
  const f = $derived(planner.f);
  const accountOf = (id: string) => planner.s.accounts.find((account) => account.id === id);

  /** What is really in the planner; the rest is worked out. */
  const kept = $derived(new Set(planner.s.tx.map(({ id }) => id)));
  const everything = $derived.by((): Line[] => {
    const spends = tx.map((spend): Line => {
      const category = planner.s.budgets.find((budget) => budget.id === spend.cat);
      const kind = category ?? NO_CATEGORY;
      const from = spend.account === undefined ? undefined : accountOf(spend.account);
      const name = spendName(spend, planner.t);
      const said = [name, category ? categoryName(category, planner.t) : '', from ? nameOf(from, planner.t) : ''].join('\n');
      return { said, sums: [spend.amt, spend.own ?? spend.amt], spent: spend.amt, id: spend.id, key: kept.has(spend.id) ? 'tx' : null, date: spend.date, at: spend.at ?? 0, name, icon: kind.icon, c: kind.c, amount: f.money(spend.amt, planner.s.currency), kind: 'spend' };
    });
    const moves = planner.s.moves.flatMap((move): Line[] => {
      const line = { id: move.id, key: 'moves' as const, date: move.date, at: move.at };
      if (move.kind === 'income') {
        const to = accountOf(move.account);
        const name = move.name || planner.t.accounts.income;
        return to ? [{ ...line, said: [name, planner.t.accounts.income, nameOf(to, planner.t)].join('\n'), sums: [move.amt], spent: 0, name, icon: '＋', c: '#2b9482', amount: `+${f.money(move.amt, to.currency)}`, kind: 'income' }] : [];
      }
      if (move.kind !== 'transfer') return [];
      const [from, to] = [accountOf(move.from), accountOf(move.to)];
      const name = from && to ? `${nameOf(from, planner.t)} → ${nameOf(to, planner.t)}` : '';
      return from && to ? [{ ...line, said: name, sums: [move.out, move.in], spent: 0, name, icon: '⇄', c: '#7d7f92', amount: f.money(move.in, to.currency), kind: 'transfer' }] : [];
    });
    return [...spends, ...moves].sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at);
  });
  /** Null while nobody searches. A search looks through every month; a day picked beside it is a day again. */
  let query = $state<string | null>(null);
  const asked = $derived(day === null && !!query?.trim());
  /** This month's Latest is what was written last, also on the 1st; an earlier month shows its own. */
  const lines = $derived(asked ? findLines(everything, query!) : everything.filter(({ date }) => isNow || date.startsWith(month)));
  let all = $state(false);
  function search() {
    onback();
    all = false;
    query = '';
  }
  function endSearch() {
    query = null;
    all = false;
    lens?.focus();
  }
  let lens = $state<HTMLButtonElement>();
  const sumOf = (some: readonly Line[]): number => some.reduce((sum, { spent }) => sum + spent, 0);
  function fitting(some: Line[], room: number): Line[] {
    let used = 0;
    const end = some.findIndex((line, i) => (used += 1 + (line.date === some[i - 1]?.date ? 0 : HEAD)) > room);
    return end < 0 ? some : some.slice(0, end);
  }
  const pickedDay = $derived(day === null ? null : `${month}-${String(day).padStart(2, '0')}`);
  /** With a day picked the list begins at it; what was before stands on below, paler. */
  const shown = $derived.by(() => {
    if (pickedDay === null) return all ? lines : fitting(lines, atFirst);
    const own = lines.filter(({ date }) => date === pickedDay);
    return [...own, ...fitting(lines.filter(({ date }) => date < pickedDay), Math.max(0, atFirst - own.length))];
  });
  const dayTotal = $derived(day === null ? 0 : tx.filter(({ date }) => date === `${month}-${String(day).padStart(2, '0')}`).reduce((sum, { amt }) => sum + amt, 0));
  const heading = $derived(day === null ? t.latest : f.date(parseDay(`${month}-${String(day).padStart(2, '0')}`), { day: 'numeric', month: 'long', weekday: 'short' }));

  const days = $derived.by(() => {
    const found: { date: string; lines: Line[]; spent: number }[] = [];
    for (const line of shown) {
      if (found.at(-1)?.date !== line.date) found.push({ date: line.date, lines: [], spent: 0 });
      found.at(-1)!.lines.push(line);
    }
    // The sum is of the whole day, also of what stands under “Show all”.
    for (const one of found) one.spent = sumOf(lines.filter(({ date }) => date === one.date));
    return found;
  });
  const dayName = (date: string): string => (date === planner.s.day ? planner.t.journal.today : f.date(parseDay(date), { weekday: 'short', day: 'numeric', month: 'long', ...(date.slice(0, 4) !== planner.s.day.slice(0, 4) && asked && { year: 'numeric' }) }));
  const howMany = (date: string): number => lines.filter((line) => line.date === date).length;

  /** A day has fewer lines than the month: the card keeps its height, or the page would jump at every pick. */
  let card: HTMLElement;
  let tall = $state(0);
  $effect.pre(() => {
    if (day !== null && !tall && card) tall = card.offsetHeight;
    if (day === null) tall = 0;
  });

  function showAll() {
    all = true;
  }
  function fold() {
    all = false;
    card.scrollIntoView({ block: 'nearest' });
  }
  function remove(line: Line) {
    if (line.key) planner.removeWithUndo(line.key, line.id, ...(line.key === 'tx' ? [t.removed] : []));
  }
</script>

<section class={["card txs", { full: all && day === null }]} style:min-height={day === null ? undefined : `${tall}px`} bind:this={card}>
  {#if query !== null && day === null}
    <search>
      <Search size={16} />
      <!-- svelte-ignore a11y_autofocus -->
      <input autofocus placeholder={t.search} aria-label={t.search} enterkeyhint="search" autocomplete="off" bind:value={query} oninput={() => (all = false)} onkeydown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        endSearch();
      }} />
      <button class="ib" aria-label={planner.t.common.close} onclick={endSearch}><X size={15} /></button>
    </search>
  {:else}<div class="top">
    <h3>{heading}{#if day !== null}<small>{f.money(dayTotal, planner.s.currency)}</small>{/if}</h3>
    {#if day !== null}<button class="back" onclick={onback}>← {t.latest}</button>{:else if everything.length}<button class="ib lens" aria-label={t.search} title={t.search} bind:this={lens} onclick={search}><Search size={16} /></button>{/if}
  </div>{/if}
  {#if asked}<p class="found" aria-live="polite">{#if lines.length}{t.found} {lines.length}{#if sumOf(lines)}<small>{f.money(sumOf(lines), planner.s.currency)}</small>{/if}{:else}{t.notFound}{/if}</p>{:else if isNow && day === null && query === null}<QuickLine />{/if}
  {#each days as one (one.date)}
    {#if one.date !== pickedDay}
      <h4 class={{ before: pickedDay !== null }}>{dayName(one.date)}{#if howMany(one.date) > 1 && one.spent}<small>{f.money(one.spent, planner.s.currency)}</small>{/if}</h4>
    {/if}
    {#each one.lines as line (line.id)}
      {const opens = $derived(line.key !== null)}
      <div class={{ line: true, opens, before: pickedDay !== null && line.date !== pickedDay }}>
        <i style:background={pale(line.c)} style:color={line.c}>{line.icon}</i>
        <b>{#if opens}<button class="open" onclick={() => onopen({ id: line.id, kind: line.kind })}>{line.name}</button>{:else}{line.name}{/if}</b>
        <em class={line.kind}>{line.amount}</em>
        {#if planner.locked}{:else if !line.key}<span class="ib"></span>{:else}<button class="ib" aria-label={t.remove(line.name)} onclick={() => remove(line)}><X size={13} /></button>{/if}
      </div>
    {/each}
  {:else}
    {#if !asked && (!isNow || day !== null)}<p>{t.nothing}</p>{/if}
  {/each}
  {#if day === null && lines.length > shown.length}<button class="unfold" onclick={showAll}>{t.showAll(lines.length)}<ChevronDown size={15} /></button>{:else if day === null && all}<button class="unfold up" onclick={fold}>{planner.t.accounts.fewer}<ChevronDown size={15} /></button>{/if}
</section>

<style>
  .top {
    display: flex !important;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: 10px;
    padding: 0 !important;
    border: 0 !important;
  }
  .txs .top h3 {
    margin: 0;
  }
  search {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    padding: 0 4px 0 14px;
    border-radius: 14px;
    background: var(--row2);
    color: var(--mut);
  }
  search:focus-within {
    box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--accent-ink), transparent 55%);
  }
  search :global(svg) {
    flex: none;
  }
  search input {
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
  .txs search .ib,
  .txs .lens {
    margin: 0;
  }
  .txs .lens {
    align-self: center;
    /* Its round is for the finger; the line is as high as the words in it. */
    margin: -12px -7px -12px 0;
    opacity: 0.6;
  }
  .txs .lens:hover {
    opacity: 1;
  }
  .found {
    margin: 12px 0 0;
    font-size: 13px;
    color: var(--mut);
  }
  .found small {
    margin-left: 9px;
    font-size: 13px;
    color: var(--ink);
  }
  .top h3 small {
    margin-left: 10px;
    font-size: 13px;
    font-weight: 500;
    color: var(--mut);
  }
  .top h3::first-letter {
    text-transform: uppercase;
  }
  .top + div {
    border-top: 0;
  }
  .txs .back {
    font-size: 12.5px;
    color: var(--mut);
    opacity: 1;
  }
  .before {
    opacity: 0.42;
    transition: opacity 0.2s;
  }
  .before:hover,
  .before:focus-within {
    opacity: 1;
  }
  h4 {
    display: flex;
    gap: 9px;
    margin: 12px 0 3px;
    font: 500 12.5px var(--sans, inherit);
    color: var(--mut);
  }
  h4::first-letter {
    text-transform: uppercase;
  }
  h4 small {
    font-size: 12.5px;
  }
  .txs .line {
    position: relative;
    border: 0;
    padding: 6px 8px;
    margin: 0 -8px;
    border-radius: 13px;
    transition: background 0.2s;
  }
  .txs .opens:hover {
    background: var(--row2);
  }
  .txs .open {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    font: inherit;
    opacity: 1;
  }
  /* The whole line opens it; one button for a screen reader. */
  .open::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 13px;
  }
  .open:focus-visible {
    outline: none;
  }
  :global(:where(html:not([data-input="pointer"]))) .open:focus-visible::after {
    outline: 2px solid var(--accent-ink);
  }
  .line .ib {
    position: relative;
    z-index: 1;
  }
  @media (hover: hover) {
    /* The amounts end at the card's edge; the cross comes when it is wanted, and the amount gives way. */
    .txs .line .ib {
      position: absolute;
      right: 4px;
      margin: 0;
      opacity: 0;
      transition: opacity 0.15s;
    }
    .txs .line em {
      transition: transform 0.2s var(--ez);
    }
    .txs .opens:hover em,
    :global(:where(html:not([data-input="pointer"]))) .txs .opens:focus-within em,
    .txs .line:has(button.ib):hover em {
      transform: translateX(-28px);
    }
    .txs .line:hover .ib,
    .txs .line .ib:focus-visible,
    :global(:where(html:not([data-input="pointer"]))) .txs .line:focus-within .ib {
      opacity: 0.6;
    }
  }
  .txs .income {
    color: color-mix(in srgb, var(--good), var(--ink) 25%);
  }
  .txs .transfer {
    font-weight: 500;
    color: var(--mut);
  }
  .txs b {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .txs span {
    flex: none;
  }
  .txs .ib {
    width: 30px;
    margin: -6px -8px -6px 0;
    opacity: 0.45;
  }
  /* The card's other buttons are crosses, and pale. */
  .txs .unfold {
    opacity: 1;
  }
</style>
