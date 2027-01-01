<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import { categoryName } from '../../../../life/domain/originals';
  import { usePlanner } from '../../../../life/planner.svelte';
  import { nameOf } from './kinds';

  /** `coffee 40`, Enter: an expense without a form. Here a line is never anything else. */
  const planner = usePlanner();
  const f = $derived(planner.f);
  let text = $state('');

  const example = $derived(planner.expenseExample());
  const read = $derived(text.trim() ? planner.readExpense(text) : null);
  const expense = $derived(read && planner.settleExpense(read));
  const kind = $derived(expense && planner.s.budgets.find(({ id }) => id === expense.cat));
  const payer = $derived(planner.s.accounts.find(({ id }) => id === (expense?.account ?? read?.account)));
  const said = $derived(expense ? (payer ? `${f.money(expense.own!, payer.currency)} · ${nameOf(payer, planner.t)}` : f.money(expense.amt, planner.s.currency)) : '');

  function add(event: SubmitEvent) {
    event.preventDefault();
    if (!expense) return;
    planner.addExpense(expense);
    text = '';
  }
</script>

<form onsubmit={add}>
  <Plus size={16} />
  <input placeholder={example} aria-label={planner.t.expenseForm.title} enterkeyhint="done" autocomplete="off" disabled={planner.locked} bind:value={text} />
  <span aria-live="polite">{#if expense && kind}<small role="img" aria-label={categoryName(kind, planner.t)} title={categoryName(kind, planner.t)}>{kind.icon}</small>{/if}{said}</span>
</form>

<style>
  form {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    /* It is one thing, the days under it another. */
    margin: 0 0 22px;
    padding: 0 14px;
    border-radius: 14px;
    background: var(--row2);
    color: var(--mut);
  }
  form :global(svg) {
    flex: none;
  }
  input {
    flex: 1;
    min-width: 0;
    /* A letter reaches a little over its own edge, and a field cuts at its own. */
    margin-left: -4px;
    padding: 6px 4px !important;
    line-height: 1.4;
    border: 0 !important;
    background: none !important;
    box-shadow: none !important;
    font-size: 14px;
    color: var(--ink);
  }
  form:focus-within {
    box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--accent-ink), transparent 55%);
  }
  span {
    flex: none;
    max-width: 55%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12.5px;
  }
  small {
    margin-right: 7px;
    font-size: 14px;
  }
</style>
