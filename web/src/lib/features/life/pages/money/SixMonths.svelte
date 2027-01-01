<script lang="ts">
  import { parseDay } from '../../../../life/domain/dates';
  import { lastMonths } from '../../../../life/domain/spending';
  import type { Spend } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import Pieces from '../../ui/Pieces.svelte';
  import { changeSoFar } from './compare';

  /** `month`: the one the page shows, `2027-01`. */
  let { tx, month: shown, onpick }: { tx: Spend[]; month: string; onpick: (month: string) => void } = $props();

  const planner = usePlanner();
  const t = $derived(planner.t.money);
  const f = $derived(planner.f);
  const today = $derived(parseDay(planner.s.day));
  const months = $derived(lastMonths(tx, today));
  const highest = $derived(Math.max(1, ...months.map(({ total }) => total)));
  /** From here on an amount is wider than its column. */
  const LONG = 100_000;
  const change = $derived(changeSoFar(tx, today));
</script>

<section class="card m6">
  <h3>{t.lastMonths}</h3>
  {#if change !== null}
    <p><Pieces text={change <= 0 ? t.down(-change / 100) : t.up(change / 100)} /></p>
  {/if}
  <div class="bars">
    {#each months as { month, total }, i (month)}
      <button class={{ on: month === shown }} aria-pressed={month === shown} onclick={() => onpick(month)}>
        <small>{highest < LONG ? f.money(Math.round(total), planner.s.currency) : f.compact(total)}</small>
        <i style:height="calc((100% - 44px) * {total / highest})" style:animation-delay="{i * 60}ms"></i>
        <span>{f.date(parseDay(`${month}-01`), { month: 'short' })}</span>
      </button>
    {/each}
  </div>
</section>

<style>
  .bars > button {
    border-radius: 11px;
  }
  .bars > button:not(.on):hover i {
    background: color-mix(in srgb, var(--accent-ink), transparent 72%);
  }

  @media (max-width: 767px) {
    .bars {
      gap: 8px;
    }
    .bars > button {
      min-width: 0;
    }
  }
</style>
