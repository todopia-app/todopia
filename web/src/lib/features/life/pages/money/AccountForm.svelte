<script lang="ts">
  import { untrack } from 'svelte';
  import { ACCOUNT_KINDS, beginsAside } from '../../../../life/domain/accounts';
  import { CURRENCY_IDS, type CurrencyId } from '../../../../life/domain/currencies';
  import type { Account, AccountKind } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import Select from '../../ui/Select.svelte';
  import { LOOKS } from './kinds';
  import MoneyField from './MoneyField.svelte';

  /** `account`: the one that is changed; without it a new one begins. `fixed`: its currency can no longer change. */
  let { account, fixed = false, ondone }: { account?: Account; fixed?: boolean; ondone: () => void } = $props();

  const planner = usePlanner();
  const t = $derived(planner.t.accounts);
  const currencies = $derived(CURRENCY_IDS.map((id) => [id, `${id} · ${planner.t.currencies[id]}`] as const));
  const begun = untrack(() => account);
  /** What the person called it; until then it is called as its kind, and follows it. */
  let typed = $state(begun?.name || undefined);
  let kind = $state<AccountKind>(begun?.kind ?? 'card');
  let currency = $state<CurrencyId>(begun?.currency ?? planner.s.currency);
  let aside = $state(begun?.aside ?? false);
  let sum = $state<number | null>(null);
  const isReady = $derived(!planner.locked && (account !== undefined || sum !== null));

  function save(event: SubmitEvent) {
    event.preventDefault();
    if (!isReady) return;
    const said = { name: (typed ?? '').trim().slice(0, 60), kind, currency };
    if (account) planner.changeAccount(account.id, { ...said, aside });
    else planner.openAccount({ ...said, aside: beginsAside(kind), sum: sum! });
    ondone();
  }
</script>

<form onsubmit={save}>
  <div class="flds">
    <div class="picks cats" role="group" aria-label={t.kind}>
      {#each ACCOUNT_KINDS as one (one)}
        {const Icon = $derived(LOOKS[one].icon)}
        <button type="button" class={{ on: kind === one }} aria-pressed={kind === one} onclick={() => (kind = one)}><Icon size={16} />{t.kinds[one]}</button>
      {/each}
    </div>
    {#if !account}
      <div class="named"><small aria-hidden="true">{t.howMuch}</small><MoneyField first signed label={t.howMuch} {currency} bind:value={sum} /></div>
    {/if}
    <div class="named"><small aria-hidden="true">{t.currency}</small><Select label={t.currency} items={currencies} disabled={fixed} bind:value={currency} /></div>
    <!-- Its words stand in the field from the start: an empty one was taken for the amount. -->
    <label class="named plain">
      <small>{t.name}</small>
      <input maxlength="60" placeholder={t.kinds[kind]} value={typed ?? t.kinds[kind]} onfocus={(event) => typed === undefined && event.currentTarget.select()} oninput={(event) => (typed = event.currentTarget.value)} />
    </label>
    {#if account}<label class="chk"><input type="checkbox" bind:checked={aside} />{t.setAside}</label>{/if}
  </div>
  <div class="row end"><button class="btn" disabled={!isReady}>{account ? planner.t.common.save : t.add}</button></div>
</form>

<style>
  .cats button {
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .named {
    display: grid;
    gap: 5px;
  }
  .named small {
    padding-left: 2px;
    font-size: 13px;
    color: var(--mut);
  }
  .chk {
    min-height: 36px;
  }
</style>
