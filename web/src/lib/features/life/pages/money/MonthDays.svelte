<script lang="ts">
  import { parseDay } from '../../../../life/domain/dates';
  import { spendName } from '../../../../life/domain/originals';
  import type { MonthOfSpending } from '../../../../life/domain/spending';
  import type { Spend } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import type { quietDays } from './quiet';

  /** The month as a calendar: a day is as strong as what was spent on it, a quiet one is green. `picked`: the day Latest shows. */
  let { tx, spending, quiet, picked, onpick }: { tx: Spend[]; spending: MonthOfSpending; quiet: ReturnType<typeof quietDays>; picked: number | null; onpick: (day: number | null) => void } = $props();

  const planner = usePlanner();
  const t = $derived(planner.t.money);
  const f = $derived(planner.f);

  const first = $derived(parseDay(`${spending.month}-01`));
  const lead = $derived((first.getDay() - f.firstDay + 7) % 7);
  /** 7 January 2024 was a Sunday. */
  const names = $derived(Array.from({ length: 7 }, (_, i) => f.date(new Date(2024, 0, 7 + f.firstDay + i), { weekday: 'short' })));

  /** The rent would leave every other day pale: a square root keeps small days apart from none. */
  const highest = $derived(Math.max(1, ...spending.byDay));
  const strength = (amount: number): number => Math.round(14 + Math.sqrt(amount / highest) * 66);
  const today = $derived(planner.s.day.startsWith(spending.month) ? Number(planner.s.day.slice(8)) : 0);
  const dateOf = (day: number): string => f.date(new Date(first.getFullYear(), first.getMonth(), day), { day: 'numeric', month: 'long' });
  /** In a cell there is room for a whole number: `58`, `1,321`, `12K`. */
  const brief = (amount: number): string => (amount < 10_000 ? f.number(Math.max(1, Math.round(amount)), 0) : f.compact(amount));

  /** What was bought on each day, the dearest first. */
  const bought = $derived.by(() => {
    const days: Spend[][] = spending.byDay.map(() => []);
    for (const spend of tx) if (spend.date.startsWith(spending.month)) days[Number(spend.date.slice(8)) - 1]?.push(spend);
    return days.map((day) => day.sort((a, b) => b.amt - a.amt).map((spend) => spendName(spend, planner.t)).filter(Boolean));
  });
  const said = (day: number): string => [t.onDay(dateOf(day), f.money(spending.byDay[day - 1] ?? 0, planner.s.currency)), ...(bought[day - 1]?.length ? [bought[day - 1]!.join(f.comma)] : [])].join('\n');
</script>

<section class="card mdays" aria-label={t.byDay(f.date(first, { month: 'long' }))}>
  <h3>{t.byDay(f.date(first, { month: 'long' }))}</h3>
  <div class="grid names" aria-hidden="true">{#each names as name (name)}<small>{name}</small>{/each}</div>
  <div class="grid">
    {#each spending.byDay as amount, i (i)}
      {const ahead = $derived(i >= spending.daysSoFar)}
      <button
        class={{ y: !amount && quiet.days[i] === 'quiet', deep: strength(amount) > 52 && amount > 0, has: amount > 0, istoday: i + 1 === today, on: picked === i + 1 }}
        style:--s="{amount ? strength(amount) : 0}%"
        style:grid-column-start={i ? undefined : lead + 1}
        disabled={ahead}
        aria-pressed={picked === i + 1}
        aria-label={said(i + 1)}
        title={ahead ? undefined : said(i + 1)}
        onclick={() => onpick(picked === i + 1 ? null : i + 1)}><small>{i + 1}</small>{#if amount}<b>{brief(amount)}</b>{/if}</button>
    {/each}
  </div>
</section>

<style>
  h3 {
    margin-bottom: 10px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 5px;
  }
  .names {
    margin-bottom: 5px;
  }
  small {
    font-size: 11px;
    text-align: center;
    color: var(--mut);
  }
  button {
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 1px;
    height: 36px;
    min-width: 0;
    border-radius: 10px;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
    color: var(--mut);
    background: color-mix(in srgb, var(--accent-ink) var(--s), transparent);
    transition: scale 0.2s var(--ez), box-shadow 0.2s;
  }
  button small {
    font-size: 11px;
    color: inherit;
  }
  button b {
    font-size: 12.5px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  .has {
    color: var(--ink);
  }
  /* The amount is what one looks for; the day's number steps back. */
  .has small {
    font-size: 10px;
    opacity: 0.72;
  }
  .deep {
    color: var(--card);
  }
  .y {
    color: color-mix(in srgb, var(--good), var(--ink) 45%);
    background: color-mix(in srgb, var(--good), transparent 80%);
  }
  .istoday {
    font-weight: 700;
    color: var(--ink);
  }
  .deep.istoday {
    color: var(--card);
  }
  button:disabled {
    opacity: 0.55;
    cursor: var(--cursor-arrow);
  }
  button:not(:disabled):hover {
    scale: 1.06;
  }
  .on {
    box-shadow: 0 0 0 2px var(--card), 0 0 0 3.5px var(--ink);
  }
  @media (max-width: 767px) {
    button {
      height: 46px;
    }
  }
</style>
