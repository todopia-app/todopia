<script lang="ts">
  import { untrack } from 'svelte';
  import type { Account, Move } from '../../../../life/domain/types';
  import { isOpen } from '../../../../life/domain/accounts';
  import { cents, convert, inCoins } from '../../../../life/domain/rates';
  import { usePlanner } from '../../../../life/planner.svelte';
  import MoneyField from './MoneyField.svelte';
  import PickAccount from './PickAccount.svelte';

  /** `start`: the account whose window this is. `transfer`: the one that is changed; without it a new one begins. */
  let { start, transfer, ondone }: { start?: string; transfer?: Extract<Move, { kind: 'transfer' }>; ondone: () => void } = $props();
  const old = untrack(() => transfer);

  const planner = usePlanner();
  const t = $derived(planner.t.accounts);
  /** One closed since is still offered to a transfer that has it. */
  const accounts = $derived(planner.s.accounts.filter((account) => isOpen(account) || account.id === old?.from || account.id === old?.to));
  const byId = (id: string): Account | undefined => accounts.find((account) => account.id === id);
  let from = $state(untrack(() => old?.from ?? start ?? planner.usualAccount()?.id ?? ''));
  /** Cash first: most of the time somebody was at a machine. */
  let to = $state(untrack(() => old?.to ?? (accounts.find(({ id, kind }) => id !== from && kind === 'cash') ?? accounts.find(({ id }) => id !== from))?.id ?? ''));

  let out = $state<number | null>(old?.out ?? null);
  let date = $state(old?.date ?? '');
  /** What the bank really gave, once somebody writes it. */
  let written = $state<number | null>(null);
  let isWritten = $state(false);

  const [source, target] = $derived([byId(from), byId(to)]);
  const isOneCurrency = $derived(source?.currency === target?.currency);
  const byRate = $derived.by(() => {
    if (!source || !target || !out) return null;
    // What the bank gave then, not what it gives now.
    if (old && from === old.from && to === old.to && old.out) return inCoins((out * old.in) / old.out, target.currency);
    const sum = convert(out, source.currency, target.currency, planner.rates);
    return sum === null ? null : inCoins(sum, target.currency);
  });
  const arrives = $derived(isOneCurrency ? out : isWritten ? written : byRate);
  const hasNoRate = $derived(source && target ? convert(1, source.currency, target.currency, planner.rates) === null : false);
  const isReady = $derived(!planner.locked && source && target && from !== to && (out ?? 0) > 0 && (arrives ?? 0) > 0);

  /** The same account at both ends: the other end takes what this one had. */
  function swap(end: 'from' | 'to', before: string) {
    if (from === to) {
      if (end === 'from') to = before;
      else from = before;
    }
    isWritten = false;
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    if (!isReady) return;
    const sums = { from, to, out: cents(out!), in: cents(arrives!) };
    if (old) {
      planner.upd('moves', old.id, { ...sums, date: date || old.date } as Partial<Move>);
      return ondone();
    }
    planner.transfer(sums);
    planner.toast({ icon: 'wallet', title: planner.t.expenseForm.saved(planner.f.money(cents(out!), source!.currency)) });
    ondone();
  }
  function remove() {
    planner.removeWithUndo('moves', old!.id);
    ondone();
  }
</script>

<form onsubmit={save}>
  <div class="flds">
    <PickAccount label={t.from} {accounts} bind:value={from} onchange={(before) => swap('from', before)} />
    <PickAccount label={t.to} {accounts} bind:value={to} onchange={(before) => swap('to', before)} />
    {#if source && target}
      <MoneyField first label={t.leaves} currency={source.currency} bind:value={out} />
      {#if !isOneCurrency}
        <p>{t.arrives}</p>
        <MoneyField
          label={t.arrives}
          currency={target.currency}
          bind:value={
            () => arrives,
            (value) => {
              written = value;
              isWritten = value !== null;
            }
          }
        />
        {#if hasNoRate}<p>{t.bothAmounts}</p>{/if}
      {/if}
    {/if}
    {#if old}<input type="date" aria-label={planner.t.common.day} bind:value={date} />{/if}
  </div>
  <div class="row end">{#if old}<button type="button" class="btn ghost2" disabled={planner.locked} onclick={remove}>{planner.t.common.delete}</button>{/if}<button class="btn" disabled={!isReady}>{old ? planner.t.common.save : t.transfer}</button></div>
</form>

<style>
  p {
    padding: 0 2px;
    font-size: 13px;
    color: var(--mut);
  }
</style>
