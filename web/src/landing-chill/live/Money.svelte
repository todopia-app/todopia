<!-- This month: what is left, where it went, and a few things one could buy. -->
<script lang="ts">
  import { budgetsOf } from "../../lib/life/domain/limits";
  import { parseDay } from "../../lib/life/domain/dates";
  import { monthOfSpending } from "../../lib/life/domain/spending";
  import { usePlanner } from "../../lib/life/planner.svelte";
  import Budgets from "../../lib/features/life/pages/money/Budgets.svelte";
  import Latest from "../../lib/features/life/pages/money/Latest.svelte";
  import SpentCard from "../../lib/features/life/pages/money/SpentCard.svelte";

  let { label, spends }: { label: string; spends: readonly (readonly [name: string, amount: number, category: string])[] } = $props();
  const planner = usePlanner();
  const today = $derived(parseDay(planner.s.day));
  const month = $derived(planner.s.day.slice(0, 7));
  const budgets = $derived(budgetsOf(planner.s.budgets, month, month));
  const spending = $derived(monthOfSpending(planner.s.tx, budgets, month, today));
</script>

<div class="try" role="group" aria-label={label}>
  {#each spends as [name, amt, cat] (name)}
    <button type="button" onclick={() => planner.addExpense({ name, amt, cat })}>{name} <b>{planner.f.money(amt, planner.s.currency)}</b></button>
  {/each}
</div>
<div class="two">
  <SpentCard {spending} month={planner.f.date(today, { month: "long" })}><Budgets {spending} {budgets} isNow /></SpentCard>
  <Latest tx={planner.s.tx} {month} day={null} isNow onback={() => {}} onopen={() => {}} />
</div>

<style>
  .try {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 18px;
  }
  .try button {
    min-height: 48px;
    padding: 0 20px;
    border-radius: 999px;
    font-size: 16px;
    color: #fdf8f0;
    background: rgb(255 255 255 / 0.14);
    transition: transform 0.14s;
  }
  .try button:active {
    transform: scale(0.96);
  }
  .try b {
    margin-left: 6px;
  }
  .two {
    display: grid;
    gap: 15px;
    align-items: start;
  }
  @media (min-width: 900px) {
    .two {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
