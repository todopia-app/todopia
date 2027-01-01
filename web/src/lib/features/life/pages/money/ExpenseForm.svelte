<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import { untrack } from 'svelte';
  import { isOpen } from '../../../../life/domain/accounts';
  import { categoryName, ORIGINALS, spendName } from '../../../../life/domain/originals';
  import { cents, convert, inCoins } from '../../../../life/domain/rates';
  import type { Day, Move, Spend } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import Modal from '../../ui/Modal.svelte';
  import Segmented from '../../ui/Segmented.svelte';
  import { categoriesOf } from './budget';
  import CategoryForm from './CategoryForm.svelte';
  import MoneyField from './MoneyField.svelte';
  import PickAccount from './PickAccount.svelte';

  /** `spend` or `income`: the one that is changed; without them a new one begins. */
  let { day, spend, income, onclose }: { day: Day; spend?: Spend; income?: Extract<Move, { kind: 'income' }>; onclose: () => void } = $props();
  const old = untrack(() => spend ?? income);

  const WAYS = ['expense', 'income'] as const;

  const planner = usePlanner();
  const t = $derived(planner.t.expenseForm);
  /** One closed since is still offered to what was paid from it. */
  const accounts = $derived(planner.s.accounts.filter((account) => isOpen(account) || account.id === old?.account));
  const main = $derived(planner.s.currency);
  /** One that was removed is still offered to an expense that has it. */
  const kinds = $derived([...categoriesOf(planner.s.budgets), ...planner.s.budgets.filter((budget) => budget.gone && budget.id === spend?.cat)]);

  let way = $state<(typeof WAYS)[number]>(untrack(() => (income ? 'income' : 'expense')));
  /** As it stands in the field: names of ours are kept in English. */
  const called = untrack(() => (spend ? spendName(spend, planner.t) : (income?.name ?? '')));
  let name = $state(called);
  /** An expense keeps a category that is gone until another is picked. */
  let category = $state(untrack(() => spend?.cat ?? (kinds.find(({ id }) => id === 'food') ?? kinds[0])?.id ?? ''));
  let isNewKind = $state(false);
  // svelte-ignore state_referenced_locally
  let date = $state(old?.date ?? day);
  let accountId = $state(untrack(() => (old ? old.account : planner.usualAccount()?.id) ?? ''));
  /** Written without an account, or its account is gone: it stays in the main currency and moves no balance. */
  const isLoose = untrack(() => spend !== undefined && !planner.s.accounts.some(({ id }) => id === spend.account));
  /** Another device may have removed it meanwhile. */
  const account = $derived(isLoose ? undefined : (accounts.find(({ id }) => id === accountId) ?? accounts[0]));
  const before = untrack(() => (income ? income.amt : spend ? (isLoose ? spend.amt : (spend.own ?? spend.amt)) : null));
  let amount = $state<number | null>(before);

  /** The months are counted in the main currency: without a rate only the person knows what it was. */
  let same = $state<number | null>(null);
  /** Neither the sum nor the account changed: what it was worth that day stays. */
  const isSameSum = $derived(spend !== undefined && amount === before && (isLoose || account?.id === spend.account));
  const needsSame = $derived(way === 'expense' && !isSameSum && account !== undefined && convert(1, account.currency, main, planner.rates) === null);
  const isReady = $derived((amount ?? 0) > 0 && (!needsSame || (same ?? 0) > 0) && !planner.locked);

  /** What the person picked by hand is no longer filled in from the words. */
  const chosen = { amount: false, category: false, account: false };
  /** The thing alone, without the sum and the account that stood behind it. */
  let thing: string | null = null;
  function say(text: string) {
    name = text;
    thing = null;
    if (old) return;
    const read = planner.readExpense(text);
    if (read.account && !chosen.account) accountId = read.account;
    if (read.category && !chosen.category && kinds.some(({ id }) => id === read.category)) category = read.category;
    const payer = accounts.find(({ id }) => id === accountId);
    if (!chosen.amount) {
      const paid = read.amount === undefined ? null : convert(read.amount, read.currency ?? payer?.currency ?? main, payer?.currency ?? main, planner.rates);
      amount = paid === null ? null : inCoins(paid, payer?.currency ?? main);
      if (read.amount !== undefined || read.account) thing = read.title;
    }
  }
  const example = untrack(() => planner.expenseExample());

  function save(event: SubmitEvent) {
    event.preventDefault();
    if (!isReady) return;
    const sum = cents(amount!);
    const on = date || day;
    if (income) planner.upd('moves', income.id, { date: on, amt: sum, name: name.trim(), ...(account && { account: account.id }) } as Partial<Move>);
    else if (way === 'income' && account) planner.addIncome({ account: account.id, amt: sum, name: (thing ?? name).trim(), date: on });
    else {
      const kind = kinds.find(({ id }) => id === category);
      const amt = needsSame ? cents(same!) : account ? inCoins(convert(sum, account.currency, main, planner.rates)!, main) : sum;
      if (spend) {
        const said = name.trim();
        planner.upd('tx', spend.id, { date: on, cat: category, ...(said !== called && { name: said || (kind?.name ?? ORIGINALS.expense) }), ...(!isSameSum && { amt, ...(account && { account: account.id, own: sum }) }) });
      } else planner.addExpense({ date: on, cat: category, name: (thing ?? name).trim() || (kind?.name ?? ORIGINALS.expense), amt, ...(account && { account: account.id, own: sum }) });
    }
    if (!old) planner.toast({ icon: 'wallet', title: t.saved(planner.f.money(sum, account?.currency ?? main)) });
    onclose();
  }
  function remove() {
    if (spend) planner.removeWithUndo('tx', spend.id, planner.t.money.removed);
    else if (income) planner.removeWithUndo('moves', income.id);
    onclose();
  }
  const title = $derived(old ? planner.t.common.edit : way === 'income' ? t.newIncome : t.title);
</script>

<Modal {onclose} width={400} label={title}>
  <h2>{title}</h2>
  <form onsubmit={save}>
    <div class="flds">
      {#if account && !old}<Segmented label={planner.t.money.title} value={way} items={WAYS} names={{ expense: planner.t.money.add, income: planner.t.accounts.income }} onchange={(next) => (way = next)} />{/if}
      <input
        placeholder={way === 'income' ? t.source : old ? t.what : `${t.what} ${example}`}
        aria-label={way === 'income' ? t.source : t.what}
        value={name}
        oninput={(event) => say(event.currentTarget.value)}
        {@attach (field) => {
          if (old) return;
          field.autofocus = true;
          field.focus();
        }}
      />
      {#if account}
        <MoneyField first={old !== undefined} label={t.amount} currency={account.currency} bind:value={amount} oninput={() => (chosen.amount = true)} />
        {#if needsSame}
          <MoneyField label={t.inMain(planner.f.symbol(main))} currency={main} bind:value={same} />
          <p>{planner.t.accounts.bothAmounts}</p>
        {/if}
      {:else}
        <MoneyField first={old !== undefined} label={t.amount} currency={main} bind:value={amount} oninput={() => (chosen.amount = true)} />
      {/if}
      {#if way === 'expense'}
        <div class="picks cats" role="group" aria-label={t.kind}>
          {#each kinds as budget (budget.id)}
            <button type="button" class={{ on: category === budget.id }} aria-pressed={category === budget.id} onclick={() => ((category = budget.id), (chosen.category = true))}>{budget.icon} {categoryName(budget, planner.t)}</button>
          {/each}
          <button type="button" class="more" disabled={planner.locked} aria-label={planner.t.money.newCategory} title={planner.t.money.newCategory} onclick={() => (isNewKind = true)}><Plus size={16} /></button>
        </div>
      {/if}
      {#if account && accounts.length > 1}
        <PickAccount label={way === 'income' ? planner.t.accounts.to : planner.t.accounts.from} {accounts} bind:value={() => account.id, (id) => (accountId = id)} onpick={() => (chosen.account = true)} />
      {/if}
      <input type="date" aria-label={planner.t.common.day} bind:value={date} />
    </div>
    <div class="row end">{#if old}<button type="button" class="btn ghost2" disabled={planner.locked} onclick={remove}>{planner.t.common.delete}</button>{/if}<button class="btn" disabled={!isReady}>{old ? planner.t.common.save : way === 'income' ? t.addIncome : t.save}</button></div>
  </form>
</Modal>
{#if isNewKind}<CategoryForm onadd={(id) => ((category = id), (chosen.category = true))} onclose={() => (isNewKind = false)} />{/if}

<style>
  .flds :global(.seg) {
    justify-self: start;
  }
  p {
    font-size: 12.5px;
    color: var(--mut);
  }
</style>
