<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
  import PenLine from '@lucide/svelte/icons/pen-line';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import { tick, untrack } from 'svelte';
  import { isOpen, isUntouched, worthOf, type AccountNow, type Entry } from '../../../../life/domain/accounts';
  import { daysBetween, parseDay } from '../../../../life/domain/dates';
  import { dearerFirst, inCoins, rateOf } from '../../../../life/domain/rates';
  import { usePlanner } from '../../../../life/planner.svelte';
  import { giveBack, isByKeys } from '../../ui/give-back';
  import Menu from '../../ui/Menu.svelte';
  import Modal from '../../ui/Modal.svelte';
  import AccountForm from './AccountForm.svelte';
  import { dayAndMonth } from './days';
  import { entryName } from './history';
  import { nameOf } from './kinds';
  import MoneyField from './MoneyField.svelte';
  import RateField from './RateField.svelte';
  import TransferForm from './TransferForm.svelte';

  /** `on`: as it was at the end of that day; what is counted then is written under it. */
  let { now, on = null, onclose }: { now: AccountNow; on?: string | null; onclose: () => void } = $props();

  const AT_FIRST = 20;

  const planner = usePlanner();
  const t = $derived(planner.t.accounts);
  const f = $derived(planner.f);
  const main = $derived(planner.s.currency);
  const account = $derived(now.account);
  const name = $derived(nameOf(account, planner.t));
  const inOwn = (amount: number): string => f.money(amount, account.currency);

  const worth = $derived(worthOf(now, main, planner.rates));
  const rate = $derived(rateOf(account.currency, main, planner.rates));
  const isOld = $derived(rate?.source === 'market' && daysBetween(planner.market!.date, planner.s.day) > 7);

  /** One thing at a time, in the same window: what is on it, or a form. */
  let view = $state<'account' | 'correct' | 'rate' | 'transfer' | 'edit'>(untrack(() => (on && now.balance === null ? 'correct' : 'account')));
  let all = $state(false);
  const shown = $derived(all ? now.entries : now.entries.slice(0, AT_FIRST));
  let sum = $state<number | null>(null);

  let content = $state<HTMLElement>();
  let byKeys = true;
  function show(next: typeof view) {
    byKeys = isByKeys();
    if (next === 'correct') sum = now.balance;
    view = next;
  }
  /** Back to the account, and to the button the form came from. */
  async function back() {
    const came = view;
    view = 'account';
    await tick();
    giveBack(content?.querySelector(`[data-opens="${came}"]`) ?? content?.querySelector('.ib'), byKeys);
  }
  function leave() {
    if (view === 'account' || (on && now.balance === null)) onclose();
    else void back();
  }

  function correct(event: SubmitEvent) {
    event.preventDefault();
    if (sum === null) return;
    planner.checkBalance(account.id, sum, on ?? undefined);
    if (on) onclose();
    else void back();
  }
  function remove() {
    const { id } = untrack(() => account);
    onclose();
    planner.removeAccount(id, t);
  }
  function openAgain() {
    const { id } = untrack(() => account);
    onclose();
    planner.openAgain(id);
  }
  const removeLine = (entry: Entry) => planner.removeEntry(entry, entry.kind === 'spend' ? planner.t.money.removed : planner.speech.moments.toasts.removed);
</script>

<Modal onclose={leave} width={400} label={view === 'transfer' ? t.transferTitle : name}>
  <div class="content" bind:this={content}>
    {#if view === 'transfer'}
      <h2>{t.transferTitle}</h2>
      <TransferForm start={account.id} ondone={back} />
    {:else if view === 'edit'}
      <h2>{name}</h2>
      <AccountForm {account} fixed={!isUntouched(now)} ondone={back} />
    {:else}
      {#if !on}<div class="more">
        <Menu
          label={planner.t.common.optionsFor(name)}
          trigger="ib"
          disabled={planner.locked}
          items={[
            { name: planner.t.common.edit, icon: PenLine, run: () => show('edit') },
            { name: planner.t.common.remove, icon: Trash2, run: remove }
          ]}
        />
      </div>{/if}
      <h2>{name}</h2>
      {#if on}<p class="about">{dayAndMonth(f, on, planner.s.day)}</p>{/if}
      {#if now.balance !== null || !on}<div class="tot"><strong>{now.balance === null ? '–' : inOwn(now.balance)}</strong></div>{/if}
      {#if !on}<p class="about">
        {#if account.currency !== main}
          <button class="link" data-opens="rate" disabled={planner.locked} title={t.rate} onclick={() => show(view === 'rate' ? 'account' : 'rate')}>{worth === null ? t.rate : f.money(inCoins(worth, main), main)}</button
          >{/if}{#if now.checked}{account.currency === main ? '' : f.comma}{t.checked(dayAndMonth(f, now.checked, planner.s.day))}{/if}
        {#if isOld}<br />{t.ratesFrom(dayAndMonth(f, planner.market!.date, planner.s.day))}{/if}
      </p>{/if}
      {#if view === 'rate'}
        {const [one, other] = $derived(dearerFirst(main, account.currency, planner.rates))}
        <RateField {one} {other} ondone={back} />
      {:else if view === 'correct'}
        <form onsubmit={correct}>
          <MoneyField first signed label={t.howMuch} currency={account.currency} bind:value={sum} />
          <div class="row end"><button class="btn" disabled={sum === null || planner.locked}>{planner.t.common.save}</button></div>
        </form>
      {:else}
        <div class="two">
          <button data-opens="correct" disabled={planner.locked} onclick={() => show('correct')}><PenLine size={16} />{t.correct}</button>
          {#if planner.accounts.length > 1 && !on}
            <button data-opens="transfer" disabled={planner.locked} onclick={() => show('transfer')}><ArrowLeftRight size={16} />{t.transfer}</button>
          {/if}
          {#if !isOpen(account)}<button disabled={planner.locked} onclick={openAgain}><RotateCcw size={16} />{t.reopen}</button>{/if}
        </div>
      {/if}
      <ul>
        {#each shown as entry (entry.id)}
          {const said = $derived(entryName(entry, planner.s.accounts, planner.t))}
          <li>
            <b>{said}</b>
            <small>{f.date(parseDay(entry.date), { day: 'numeric', month: 'short' })}</small>
            <em>{entry.kind !== 'opening' && entry.amount > 0 ? '+' : ''}{inOwn(entry.amount).replace('-', '−')}</em>
            {#if entry.kind !== 'opening' && !planner.locked}
              <button class="ib" aria-label={planner.t.money.remove(said)} onclick={() => removeLine(entry)}><X size={13} /></button>
            {/if}
          </li>
        {/each}
      </ul>
      {#if now.entries.length > shown.length}<button class="unfold" onclick={() => (all = true)}>{planner.t.money.showAll(now.entries.length)}<ChevronDown size={15} /></button>{/if}
    {/if}
  </div>
</Modal>

<style>
  .more {
    position: absolute;
    right: 54px;
    top: 18px;
  }
  .more :global(.menu) {
    top: 36px;
    right: 0;
  }
  h2 {
    margin: 0 30px 16px 0 !important;
    overflow-wrap: anywhere;
  }
  /* The sum goes with the name; the three dots stand beside both. */
  .more ~ h2 {
    margin: 0 70px 6px 0 !important;
  }
  .tot {
    margin: 0 0 6px;
  }
  .tot strong {
    overflow-wrap: anywhere;
  }
  .about {
    font-size: 12.5px;
    color: var(--mut);
  }
  .about .link {
    margin: 0;
  }
  .two {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .two,
  form {
    margin: 16px 0 12px;
  }
  form .end {
    margin-top: 10px;
  }
  .two button {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    min-height: 42px;
    padding: 0 12px;
    border-radius: 14px;
    font-weight: 600;
    font-size: 13.5px;
    background: color-mix(in srgb, var(--ink), transparent 93%);
    transition: background 0.2s;
  }
  .two button:hover {
    background: color-mix(in srgb, var(--ink), transparent 89%);
  }
  .two button:disabled {
    opacity: 0.45;
  }
  ul {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto auto;
    column-gap: 12px;
  }
  li {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    align-items: center;
    min-height: 36px;
  }
  li b {
    padding: 4px 0;
    line-height: 1.3;
    overflow-wrap: anywhere;
    font-weight: 500;
  }
  li small {
    font-size: 12.5px;
    color: var(--mut);
    text-align: right;
  }
  li em {
    font-style: normal;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }
  li .ib {
    margin: 0 -8px 0 -8px;
    opacity: 0.45;
  }
  li .ib:hover,
  li .ib:focus-visible {
    opacity: 1;
  }
  @media (max-width: 767px) {
    .two button,
    li {
      min-height: 44px;
    }
  }
</style>
