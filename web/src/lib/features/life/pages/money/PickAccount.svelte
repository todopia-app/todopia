<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import { tick } from 'svelte';
  import { accountsNow } from '../../../../life/domain/accounts';
  import type { Account } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import { pale } from '../parts/colour';
  import { LOOKS, nameOf } from './kinds';

  /**
   * A field that says which account it is and what is on it; the same of every other stands in the list it opens. Two of one
   * name are told apart by their money. The focus stays on the field, as with the system's own list.
   */
  let { label, value = $bindable(), accounts, onchange, onpick }: { label: string; value: string; accounts: Account[]; onchange?: (before: string) => void; /** One was taken by hand, be it the one that stood there. */ onpick?: () => void } = $props();

  const planner = usePlanner();
  const f = $derived(planner.f);
  const id = $props.id();
  const ROW = 44;
  const EDGE = 8;

  const balances = $derived(new Map(accountsNow(planner.s, planner.s.day).map(({ account, balance }) => [account.id, balance])));
  const moneyOn = ({ id: account, currency }: Account): string => {
    const balance = balances.get(account);
    return typeof balance === 'number' ? f.money(balance, currency) : f.symbol(currency);
  };
  const at = $derived(accounts.findIndex((account) => account.id === value));
  const picked = $derived(accounts[at]);

  let field: HTMLButtonElement;
  let list: HTMLElement;
  let isOpen = $state(false);
  /** The one Enter would take. */
  let active = $state(0);
  let place = $state('');

  /** Before it is drawn: under the field, or over it where there is more room. It is above the dialog, which would cut it off. */
  function beforeToggle(event: ToggleEvent) {
    if (event.newState !== 'open') return;
    active = Math.max(0, at);
    const { left, top, bottom, width } = field.getBoundingClientRect();
    const needs = accounts.length * ROW + 12;
    const [below, above] = [innerHeight - bottom - EDGE * 2, top - EDGE * 2];
    const isBelow = needs <= below || below >= above;
    place = `left:${left}px;width:${width}px;max-height:${Math.max(ROW * 2, isBelow ? below : above)}px;${isBelow ? `top:${bottom + 6}px` : `bottom:${innerHeight - top + 6}px`}`;
  }
  async function toggled(event: ToggleEvent) {
    isOpen = event.newState === 'open';
    if (!isOpen) return;
    await tick();
    show(active);
  }
  const show = (index: number) => list.children[index]?.scrollIntoView({ block: 'nearest' });

  function take(account: Account | undefined) {
    list.hidePopover();
    field.focus({ preventScroll: true });
    if (account) onpick?.();
    if (!account || account.id === value) return;
    const before = value;
    value = account.id;
    onchange?.(before);
  }

  let typed = '';
  let forget: ReturnType<typeof setTimeout> | undefined;
  /** `ca` goes to the card. */
  function seek(letter: string) {
    clearTimeout(forget);
    forget = setTimeout(() => (typed = ''), 700);
    typed += letter.toLocaleLowerCase();
    return accounts.findIndex((account) => nameOf(account, planner.t).toLocaleLowerCase().startsWith(typed));
  }
  function press(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    // `isOpen` follows a moment after the list does.
    const isShown = list.matches(':popover-open');
    const last = accounts.length - 1;
    const steps: Record<string, number> = { ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: last };
    if (event.key in steps) {
      event.preventDefault();
      if (!isShown) return list.showPopover();
      active = Math.min(last, Math.max(0, steps[event.key]!));
      return show(active);
    }
    if (isShown && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      return take(accounts[active]);
    }
    if (isShown && event.key === 'Tab') return list.hidePopover();
    if (event.key.length !== 1 || event.key === ' ') return;
    const found = seek(event.key);
    if (found < 0) return;
    if (!isShown) return take(accounts[found]);
    active = found;
    show(found);
  }
  /** What is under it moves away. */
  const closeOnScroll = (event: Event) => isOpen && event.target !== list && list.hidePopover();
</script>

<svelte:window onscrollcapture={closeOnScroll} onresize={() => isOpen && list.hidePopover()} />

{#snippet look(account: Account)}
  {const { icon: Icon, c } = $derived(LOOKS[account.kind])}
  <i style:background={pale(c)} style:color={c}><Icon size={17} /></i>
{/snippet}

<button
  type="button"
  class={['account', { open: isOpen }]}
  role="combobox"
  aria-label={label}
  aria-haspopup="listbox"
  aria-expanded={isOpen}
  aria-controls="{id}-list"
  aria-activedescendant={isOpen ? `${id}-${active}` : undefined}
  popovertarget="{id}-list"
  disabled={planner.locked}
  bind:this={field}
  onkeydown={press}
>
  {#if picked}
    {@render look(picked)}
    <span><small aria-hidden="true">{label}</small><b>{nameOf(picked, planner.t)}</b></span>
    <em>{moneyOn(picked)}</em>
  {/if}
  <ChevronDown size={16} />
</button>
<div class="list" id="{id}-list" role="listbox" aria-label={label} popover="auto" style={place} bind:this={list} onbeforetoggle={beforeToggle} ontoggle={toggled}>
  {#each accounts as account, i (account.id)}
    <!-- The keys are the field's. -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div id="{id}-{i}" class={{ active: i === active }} role="option" aria-selected={account.id === value} tabindex="-1" onpointermove={() => (active = i)} onmousedown={(event) => event.preventDefault()} onclick={() => take(account)}>
      {@render look(account)}
      <b>{nameOf(account, planner.t)}</b>
      <em>{moneyOn(account)}</em>
    </div>
  {/each}
</div>

<style>
  .account {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-width: 0;
    height: 54px;
    padding: 0 13px 0 10px;
    border: 1px solid var(--line);
    border-radius: 13px;
    text-align: start;
    transition:
      border 0.2s,
      box-shadow 0.2s;
  }
  .account:focus-visible {
    outline: none;
  }
  :global(:where(html:not([data-input="pointer"]))) .account:focus-visible,
  .open {
    border-color: color-mix(in srgb, var(--accent-ink), transparent 45%);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent-ink), transparent 88%);
  }
  .account > :global(svg) {
    flex: none;
    color: var(--mut);
    transition: transform 0.3s var(--ez);
  }
  .open > :global(svg) {
    transform: rotate(180deg);
  }
  i {
    flex: none;
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 11px;
  }
  span {
    flex: 1;
    min-width: 0;
    line-height: 1.28;
  }
  small {
    display: block;
    font-size: 11.5px;
    color: var(--mut);
  }
  b {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14px;
    font-weight: 600;
  }
  em {
    flex: none;
    font-size: 13px;
    font-style: normal;
    font-variant-numeric: tabular-nums;
    color: var(--mut);
  }
  .list {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 6px;
    border: 0;
    border-radius: 16px;
    background: var(--card);
    color: var(--ink);
    box-shadow:
      0 18px 44px -14px rgba(30, 30, 40, 0.38),
      0 0 0 1px var(--line);
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
  .list:popover-open {
    animation: pp-mn 0.22s var(--ez);
  }
  .list > div {
    display: flex;
    align-items: center;
    gap: 11px;
    height: 44px;
    padding: 0 10px 0 8px;
    border-radius: 11px;
    cursor: var(--cursor-hand);
  }
  .list i {
    width: 28px;
    height: 28px;
    border-radius: 9px;
  }
  .list b {
    flex: 1;
    min-width: 0;
    font-weight: 500;
  }
  .list [aria-selected='true'] b {
    font-weight: 650;
  }
  .active {
    background: var(--row2);
  }
  @media (prefers-reduced-motion: reduce) {
    .list:popover-open {
      animation: none;
    }
  }
</style>
