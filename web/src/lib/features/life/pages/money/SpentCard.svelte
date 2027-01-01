<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import { tick, type Snippet } from 'svelte';
  import { clamp } from '../../../../life/domain/misc';
  import type { MonthOfSpending } from '../../../../life/domain/spending';
  import { piecesOf } from '../../../../life/words/texts';
  import { usePlanner } from '../../../../life/planner.svelte';
  import Editable from '../parts/Editable.svelte';
  import { monthAmount } from './budget';
  import MonthAmount from './MonthAmount.svelte';
  import { giveBack, isByKeys } from '../../ui/give-back';

  interface Props {
    spending: MonthOfSpending;
    /** Its name, `December`. */
    month: string;
    /** Given while the categories are not shown. */
    onsplit?: () => void;
    /** What is on hand, where it is known. */
    onHand?: number | null;
    /** The categories. */
    children?: Snippet;
  }
  let { spending, month, onsplit, onHand = null, children }: Props = $props();

  const planner = usePlanner();
  const t = $derived(planner.t.money);
  const inMoney = (amount: number): string => planner.f.money(amount, planner.s.currency);
  const left = $derived(inMoney(Math.abs(spending.left)));
  const isNow = $derived(spending.daysLeft > 0);
  /** What the large number is, above it: over budget and for another month it is said behind it. */
  const heading = $derived(!isNow ? month : spending.left < 0 ? t.toGo(spending.daysLeft) : t.canSpend(month));
  const share = $derived(spending.budget ? clamp(spending.total / spending.budget, 0, 1) : 0);

  const tooMuch = $derived(isNow && onHand !== null && spending.left > onHand);

  let isChanging = $state(false);
  let change = $state<HTMLButtonElement>();
  let byKeys = true;
  function startChange() {
    byKeys = isByKeys();
    isChanging = true;
  }
  async function closeChange() {
    isChanging = false;
    await tick();
    giveBack(change, byKeys);
  }
</script>

{#if spending.budget}
  <section class="card spent" aria-label={heading}>
    <p>{heading}</p>
    <div class="tot left">
      <strong style:--letters={left.length}>{left}</strong>
      {#if spending.left < 0 || !isNow}<span>{spending.left >= 0 ? t.leftIn(month) : isNow ? t.over : t.overIn(month)}</span>{/if}
    </div>
    <div class="bar"><i style:width="{share * 100}%"></i></div>
    {#if isChanging}
      <div class="change"><MonthAmount onclose={closeChange} /></div>
    {:else}
      <p class="sums">
        {const [before, budget, after] = $derived(piecesOf(t.spentOf(inMoney(spending.total), inMoney(spending.budget))))}
        <span>
          {before}{#if isNow && monthAmount(planner.s.budgets)}
            <button class="link" disabled={planner.locked} aria-label={t.change(inMoney(spending.budget))} bind:this={change} onclick={startChange}>{budget}</button>{:else}{budget}{/if}{after}
        </span>
        {#if spending.perDay}<span>{t.aDay(inMoney(spending.perDay))}</span>{/if}
      </p>
    {/if}
    {#if tooMuch}<p class="hint">{t.moreThanOnHand}</p>{/if}
    {@render children?.()}
    {#if onsplit}<button class="unfold" disabled={planner.locked} onclick={onsplit}>{t.split}<ChevronDown size={15} /></button>{/if}
  </section>
{:else}
  <section class="card spent" aria-label={t.spentIn(month)}>
    <p>{t.spentIn(month)}</p>
    <div class="tot"><strong>{inMoney(spending.total)}</strong></div>
    {@render children?.()}
    {#if isNow}
      <div class="ask">
        <h3>{t.ask}</h3>
        <Editable><MonthAmount /></Editable>
      </div>
      {#if onsplit}<button class="unfold" disabled={planner.locked} onclick={onsplit}>{t.split}<ChevronDown size={15} /></button>{/if}
    {/if}
  </section>
{/if}

<style>
  .spent > p:first-child::first-letter {
    text-transform: uppercase;
  }
  .left strong {
    font-size: 64px;
  }
  .left span {
    font-size: 17px;
    color: var(--ink);
  }
  .spent .bar i {
    background: var(--good);
  }
  .sums {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 2px 14px;
    margin-top: 10px;
    font-size: 13px;
    color: var(--mut);
  }
  .spent .link {
    margin: 0;
    font-weight: 600;
    color: var(--ink);
  }
  .hint {
    margin-top: 6px;
    font-size: 12.5px;
    color: var(--mut);
  }
  .change {
    margin-top: 12px;
  }
  .ask {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 20px;
    margin-top: 20px;
  }
  @media (max-width: 767px) {
    .left {
      row-gap: 0;
    }
    .left strong {
      /* Three and a half million sums are as wide as the screen. */
      font-size: min(58px, 150vw / var(--letters));
      white-space: nowrap;
    }
    .spent .link {
      position: relative;
    }
    .spent .link::after {
      content: '';
      position: absolute;
      inset: -13px -8px;
    }
  }
</style>
