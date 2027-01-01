<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import { accountsAt, accountsNow, isOpen, myMoney, unwrittenSpending } from '../../../../life/domain/accounts';
  import { budgetsOf } from '../../../../life/domain/limits';
  import { convert } from '../../../../life/domain/rates';
  import { dayOf, parseDay } from '../../../../life/domain/dates';
  import { monthOf, monthOfSpending, writtenDown } from '../../../../life/domain/spending';
  import HabitPlant from '../../art/HabitPlant.svelte';
  import { usePlanner } from '../../../../life/planner.svelte';
  import PageHead from '../../ui/PageHead.svelte';
  import Editable from '../parts/Editable.svelte';
  import Empty from '../parts/Empty.svelte';
  import Turner from '../parts/Turner.svelte';
  import AccountWindow from './AccountWindow.svelte';
  import Budgets from './Budgets.svelte';
  import { budgetsInForce, hasLimits, hasOwn } from './budget';
  import ExpenseForm from './ExpenseForm.svelte';
  import Latest from './Latest.svelte';
  import MoneyForm from './MoneyForm.svelte';
  import MonthAmount from './MonthAmount.svelte';
  import MyMoney from './MyMoney.svelte';
  import MonthDays from './MonthDays.svelte';
  import SixMonths from './SixMonths.svelte';
  import SpentCard from './SpentCard.svelte';
  import { quietDays } from './quiet';

  const planner = usePlanner();
  const t = $derived(planner.t.money);
  const f = $derived(planner.f);
  /** `2027-01`; null follows the month it is now. */
  let picked = $state<string | null>(null);
  let adding = $state(false);

  const today = $derived(parseDay(planner.s.day));
  const current = $derived(monthOf(today));
  const month = $derived(picked ?? current);
  const firstDay = $derived(parseDay(`${month}-01`));
  /** Closed ones too: what their checks found missing was spent. */
  const everyAccount = $derived(accountsNow(planner.s, planner.s.day));
  const accounts = $derived(everyAccount.filter(({ account }) => isOpen(account)));
  /** The last day of an earlier month; null while the page shows now. */
  const past = $derived(month === current ? null : dayOf(new Date(firstDay.getFullYear(), firstDay.getMonth() + 1, 0)));
  /** As they stood then: a month of the past is shown whole, with what there was. */
  const standing = $derived(past ? accountsAt(planner.s, past) : accounts);
  /** A month that is over is counted in the rates of its last day. */
  const rates = $derived(planner.ratesOn(past));
  const needsRates = $derived(planner.s.accounts.some(({ currency }) => currency !== planner.s.currency));
  $effect(() => {
    if (past && needsRates) planner.askRatesOn(past);
  });
  /** With the limits it had. */
  const budgets = $derived(budgetsOf(planner.s.budgets, month, current));
  /** With what the accounts' checks found missing. */
  const spends = $derived([...planner.s.tx, ...unwrittenSpending(everyAccount, planner.s.currency, planner.rates)]);
  const spending = $derived(monthOfSpending(spends, budgetsInForce(budgets), month, today));
  /** A day is quiet by what was written down, not by what was found missing later. */
  const written = $derived(writtenDown(planner.s.tx));
  const quiet = $derived(quietDays(monthOfSpending(written, [], month, today), written));

  const hasAccounts = $derived(standing.length > 0);
  const hasSpent = $derived(spends.length > 0);
  /** The first day says nothing about quiet days, and the first month nothing about the ones before it. */
  const hasPastDays = $derived(written.some(({ date }) => date < planner.s.day));
  const hasPastMonths = $derived(spends.some(({ date }) => date < `${current}-01`));
  /** Categories are an extra: they show once one has a limit or is the person's own, or when they are asked for. */
  let isSplit = $state(false);
  const hasCategories = $derived(isSplit || hasLimits(budgets) || hasOwn(budgets));

  const hasMonth = $derived(hasSpent || spending.budget > 0 || hasAccounts);
  const onHand = $derived(myMoney(accounts, planner.s.currency, planner.rates).onHand.sum);
  /** The day picked in the calendar: Latest shows only that. */
  let day = $state<number | null>(null);

  function split() {
    isSplit = true;
  }
  function turn(by: -1 | 1) {
    go(monthOf(new Date(firstDay.getFullYear(), firstDay.getMonth() + by, 1)));
  }
  function go(next: string) {
    picked = next === current ? null : next;
    day = null;
  }
  function add() {
    adding = true;
  }

  /** The line of Latest that is open for changes. */
  let changed = $state<{ id: string; kind: 'spend' | 'income' | 'transfer' } | null>(null);
  const changedSpend = $derived(changed?.kind === 'spend' ? planner.s.tx.find(({ id }) => id === changed!.id) : undefined);
  const changedIncome = $derived.by(() => {
    const move = changed?.kind === 'income' ? planner.s.moves.find(({ id }) => id === changed!.id) : undefined;
    return move?.kind === 'income' ? move : undefined;
  });
  const changedTransfer = $derived.by(() => {
    const move = changed?.kind === 'transfer' ? planner.s.moves.find(({ id }) => id === changed!.id) : undefined;
    return move?.kind === 'transfer' ? move : undefined;
  });
  /** What came in this month, in the main currency; what has no rate is left out, as from the sum. */
  const income = $derived(
    planner.s.moves.reduce((sum, move) => {
      const to = move.kind === 'income' && move.date.startsWith(month) ? planner.s.accounts.find(({ id }) => id === move.account) : undefined;
      return to && move.kind === 'income' ? sum + (convert(move.amt, to.currency, planner.s.currency, rates) ?? 0) : sum;
    }, 0)
  );

  /** The account whose window is open. */
  let opened = $state<string | null>(null);
  const inWindow = $derived(standing.find(({ account }) => account.id === opened));
  let isNew = $state(false);
</script>

<PageHead eyebrow={t.title} title={f.date(firstDay, { month: 'long', year: 'numeric' })} sub={hasPastDays && quiet.count ? t.quietDays(quiet.count) : undefined}>
  {#if hasSpent}
    <Turner what="month" size={16} canLater={month < current} onearlier={() => turn(-1)} onlater={() => turn(1)} />
  {/if}
  <button class="btn" disabled={planner.locked} onclick={add}><Plus size={16} />{t.add}</button>
</PageHead>

{#if !hasAccounts && !planner.locked}
  <p class="first">
    <button onclick={() => (isNew = true)}><Plus size={15} />{planner.t.accounts.add}</button>
    <span>{planner.t.accounts.why}</span>
  </p>
{/if}
{#if !hasMonth}
  <Empty line={t.ask}>
    {#snippet drawing()}<HabitPlant type="tulip" color="#5f9c86" progress={0.6} size={110} />{/snippet}
    <Editable><MonthAmount /></Editable>
  </Empty>
{/if}
{#snippet mine()}<MyMoney accounts={standing} on={past} {rates} flow={{ month: f.date(firstDay, { month: 'long' }), in: income, out: spending.total }} onopen={(id) => (opened = id)} onadd={() => (isNew = true)} />{/snippet}
{#snippet latest()}<Latest tx={spends} {month} {day} isNow={month === current} onback={() => (day = null)} onopen={(line) => (changed = line)} />{/snippet}
{#snippet spent()}
  <SpentCard {spending} month={f.date(firstDay, { month: 'long' })} onHand={accounts.length ? onHand : null} onsplit={hasCategories ? undefined : split}>
    {#if hasCategories}<Budgets {spending} {budgets} isNow={month === current} />{/if}
  </SpentCard>
{/snippet}
{#snippet calendar()}<MonthDays tx={spends} {spending} {quiet} picked={day} onpick={(next) => (day = next)} />{/snippet}
{#snippet before()}{#if hasPastMonths}<SixMonths tx={spends} {month} onpick={go} />{/if}{/snippet}
<div class="mons">
  <div class="mon" data-columns={hasSpent ? 3 : 1}>
    {#if hasAccounts}{@render mine()}{/if}
    {#if hasMonth}
      <div>{@render spent()}</div>
      {#if hasSpent}
        <div>{@render latest()}</div>
        <!-- Both say when money went: this month by days, and the months before. -->
        <div class="days">{@render calendar()}{@render before()}</div>
      {/if}
    {/if}
  </div>
</div>

{#if changedSpend || changedIncome}<ExpenseForm day={planner.s.day} spend={changedSpend} income={changedIncome} onclose={() => (changed = null)} />{/if}
{#if changedTransfer}<MoneyForm form="transfer" transfer={changedTransfer} onclose={() => (changed = null)} />{/if}
{#if adding}<ExpenseForm day={month === current ? planner.s.day : dayOf(firstDay)} onclose={() => (adding = false)} />{/if}
{#if inWindow}<AccountWindow now={inWindow} on={past} onclose={() => (opened = null)} />{/if}
{#if isNew}<MoneyForm form="account" onclose={() => (isNew = false)} />{/if}

<style>
  /* A line above the cards, and no card: most people need no accounts. */
  .first {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 10px;
    margin-bottom: 12px;
    padding: 0 6px;
    color: var(--mut);
  }
  .first button {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    font-weight: 600;
    color: var(--ink);
  }
  @media (max-width: 767px) {
    .first button {
      min-height: 44px;
    }
  }
</style>
