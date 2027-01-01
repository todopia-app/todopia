<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import { clamp } from '../../../../life/domain/misc';
  import { withLimit } from '../../../../life/domain/limits';
  import { categoryName } from '../../../../life/domain/originals';
  import { UNWRITTEN, type MonthOfSpending } from '../../../../life/domain/spending';
  import type { Budget } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import { pale } from '../parts/colour';
  import { useSorter } from '../parts/sorter.svelte';
  import { COLUMN } from '../parts/sorting';
  import { categoriesOf, monthAmount, NO_CATEGORY, withoutCategory } from './budget';
  import CategoryForm from './CategoryForm.svelte';

  /** `budgets`: as they were in that month; `isNow`: a limit of the past is only read. */
  let { spending, budgets, isNow }: { spending: MonthOfSpending; budgets: Budget[]; isNow: boolean } = $props();

  const planner = usePlanner();
  const t = $derived(planner.t.money);
  const f = $derived(planner.f);
  const sign = $derived(f.symbol(planner.s.currency));
  const isSignLast = $derived(f.isSignLast(planner.s.currency));
  /** `$`, but `R$ ` with the space that Portuguese puts there. */
  const signFirst = $derived(isSignLast ? '' : f.money(1, planner.s.currency).split('1')[0]);
  /** How much of the month is over: a bar that is past the mark is ahead of it. */
  const passed = $derived(spending.daysLeft ? spending.daysSoFar / spending.byDay.length : 0);
  /** One that was removed stays in the months it was spent on. */
  const shown = $derived([...categoriesOf(budgets), ...budgets.filter((budget) => budget.gone && spending.byCategory[budget.id])]);
  const astray = $derived(withoutCategory(spending.byCategory, planner.s.budgets));
  /** Without one amount for the month its budget is these together. */
  const together = $derived(monthAmount(budgets) ? 0 : spending.budget);
  /** The category whose form is open; `new` begins one. */
  let opened = $state<Budget | 'new' | null>(null);
  const spentOn = (budget: Budget): number => spending.byCategory[budget.id] ?? 0;
  const shareOf = (budget: Budget): number => (budget.max ? clamp(spentOn(budget) / budget.max, 0, 1) : 0);

  function setMax(budget: Budget, input: HTMLInputElement) {
    const max = Math.max(0, input.valueAsNumber || 0);
    if (max === budget.max) return;
    planner.upd('budgets', budget.id, (one) => withLimit(one, max, planner.month));
  }

  /* ---------- Their order ---------- */

  let list: HTMLElement;
  /** Those that can change places; what was removed stands behind them. */
  const live = $derived(shown.filter(({ gone }) => !gone));
  const sorter = useSorter({
    layout: COLUMN,
    items: () => [...list.querySelectorAll<HTMLElement>('[data-category]')],
    isOn: () => !planner.locked,
    put: (from, to) => planner.place('budgets', live[from]!.id, live.filter((_, i) => i !== from)[to]?.id ?? null)
  });
  /** The limit is a field: a press there is for the text in it. */
  const isField = (down: PointerEvent): boolean => (down.target as Element).closest('label') !== null;
</script>

<div class={['buds', { sorting: sorter.held !== null, sorted: sorter.wasSorted }]} role="group" aria-label={t.budgets} bind:this={list}>
  {#each shown as budget, i (budget.id)}
    {const name = $derived(categoryName(budget, planner.t))}
    <!-- The name is the button that moves it by keys. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class={['bud', { moves: !budget.gone && !planner.locked, held: sorter.held === i }]} data-category={budget.gone ? undefined : budget.id} style:transform={sorter.placeOf(i)} onpointerdown={budget.gone ? undefined : (down) => isField(down) || sorter.carry(down, i)}>
      <i style:background={pale(budget.c)} style:color={budget.c}>{budget.icon}</i>
      <div>
        <p>
          <b><button class="name" disabled={planner.locked || planner.s.budgets.find(({ id }) => id === budget.id)?.gone} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onkeydown={(key) => sorter.nudge(key, i)} onclick={() => (opened = planner.s.budgets.find(({ id }) => id === budget.id) ?? null)}>{name}</button></b>
          {#if budget.gone}<span>{f.money(spentOn(budget), planner.s.currency)}</span>{:else}<label>
            {#if spentOn(budget) || budget.max}{f.money(spentOn(budget), planner.s.currency)}{/if}{#if budget.max}&nbsp;/&nbsp;{signFirst}{:else if spentOn(budget)}&nbsp;&nbsp;{/if}<input
              class={{ unset: !budget.max, last: isSignLast }}
              disabled={planner.locked}
              readonly={!isNow}
              aria-label={t.budgetOf(name)}
              type="number"
              min="0"
              inputmode="decimal"
              placeholder={isNow ? t.setLimit : ''}
              value={budget.max || ''}
              onchange={(event) => setMax(budget, event.currentTarget)}
              onkeydown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
            />{#if budget.max && isSignLast}&nbsp;{sign}{/if}
          </label>{/if}
        </p>
        {#if budget.max && !budget.gone}<div class="bar"><i style:width="{shareOf(budget) * 100}%" style:background={budget.c}></i>{#if passed}<s style:left="{passed * 100}%"></s>{/if}</div>{/if}
      </div>
    </div>
  {/each}
  {#if spending.byCategory[UNWRITTEN]}
    <div class="bud">
      <i style:background={pale(NO_CATEGORY.c)}>{NO_CATEGORY.icon}</i>
      <div>
        <p><b>{planner.t.accounts.unwritten}</b><span>{f.money(spending.byCategory[UNWRITTEN], planner.s.currency)}</span></p>
      </div>
    </div>
  {/if}
  {#if astray}
    <div class="bud">
      <i style:background={pale(NO_CATEGORY.c)}>{NO_CATEGORY.icon}</i>
      <div>
        <p><b>{t.noCategory}</b><span>{f.money(astray, planner.s.currency)}</span></p>
      </div>
    </div>
  {/if}
  <div class="foot">
    <button disabled={planner.locked} onclick={() => (opened = 'new')}><Plus size={15} />{t.newCategory}</button>
    {#if together}<span>{t.limitsTogether}&nbsp; {f.money(together, planner.s.currency)}</span>{/if}
  </div>
</div>
{#if opened}<CategoryForm category={opened === 'new' ? undefined : opened} onclose={() => (opened = null)} />{/if}

<style>
  .bud {
    position: relative;
  }
  /* As a line of the spending beside it. The amounts still end at the card's edge. */
  .moves::before {
    content: '';
    position: absolute;
    z-index: -1;
    inset: -7px -9px;
    border-radius: 13px;
    background: var(--row2);
    opacity: 0;
    transition: opacity 0.25s;
  }
  .buds:not(.sorting) .moves:hover::before {
    opacity: 1;
  }
  .moves {
    isolation: isolate;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }
  .sorting .bud:not(.held) {
    transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .sorting,
  .sorting :global(*) {
    cursor: grabbing !important;
  }
  /* It passes over the others, and their words must not shine through. */
  .held {
    z-index: 2;
    background: var(--card);
  }
  .sorted .bar i {
    animation: none;
  }
  .name {
    font: inherit;
    text-align: start;
    opacity: 1;
  }
  /* The picture opens it as well. */
  .name::after {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: 34px;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 12px;
    margin-top: 6px;
    font-size: 12.5px;
    color: var(--mut);
  }
  .foot button {
    display: flex;
    align-items: center;
    gap: 20px;
    min-height: 32px;
    padding-inline-start: 9px;
    font: inherit;
    color: inherit;
  }
  .foot button:hover {
    color: var(--ink);
  }
  .foot span {
    font-variant-numeric: tabular-nums;
  }
  .bar {
    position: relative;
  }
  s {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 2px;
    border-radius: 1px;
    background: color-mix(in srgb, var(--ink), transparent 45%);
  }
  /* `818 $ / 880 $`: no gap between the number and its sign. */
  .bud label .last {
    text-align: right;
  }
  .bud label .unset {
    width: 82px !important;
    text-align: right;
  }
  /* As wide as the words in it, where the browser can. */
  @supports (field-sizing: content) {
    .bud label .unset {
      field-sizing: content;
      width: auto !important;
      min-width: 82px;
      max-width: 150px;
    }
  }
  /* Long amounts go below the name. */
  p {
    flex-wrap: wrap;
    column-gap: 10px;
  }
  label,
  p span {
    margin-left: auto;
    white-space: nowrap;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  label {
    cursor: text;
  }
  @media (max-width: 767px) {
    .bud,
    .foot button {
      min-height: 44px;
    }
    label {
      display: flex;
      align-items: center;
      min-height: 44px;
      margin: -13px 0 -13px auto;
      font-size: 16px;
    }
    .bud label input {
      width: 58px !important;
      min-height: 44px;
    }
    .bud label .unset {
      width: 98px !important;
    }
  }
  @supports (field-sizing: content) {
    .bud label input:not(.unset) {
      field-sizing: content;
      width: auto !important;
      min-width: 0;
    }
    .bud label .unset {
      width: auto !important;
    }
  }
</style>
