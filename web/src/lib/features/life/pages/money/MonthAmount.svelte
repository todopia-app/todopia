<script lang="ts">
  import { usePlanner } from '../../../../life/planner.svelte';
  import { monthAmount, withMonthAmount } from './budget';

  /** Asks what can be spent in a month. With `onclose` it changes an amount that is there; an empty one takes it away. */
  let { onclose }: { onclose?: () => void } = $props();

  const planner = usePlanner();
  const sign = $derived(planner.f.symbol(planner.s.currency));
  const isSignLast = $derived(planner.f.isSignLast(planner.s.currency));
  let amount = $state<number | null>(monthAmount(planner.s.budgets) || null);
  const isReady = $derived(onclose !== undefined || (amount ?? 0) > 0);

  function save(event: SubmitEvent) {
    event.preventDefault();
    if (!isReady) return;
    const max = Math.max(0, Math.round((amount ?? 0) * 100) / 100);
    planner.set((state) => ({ budgets: withMonthAmount(state.budgets, max, planner.month) }));
    onclose?.();
  }
  const startHere = (field: HTMLInputElement) => {
    if (!onclose) return;
    field.focus();
    field.select();
  };
</script>

<form onsubmit={save}>
  <label>
    {#if !isSignLast}{sign}{/if}<input
      type="number"
      min="0"
      step="any"
      inputmode="decimal"
      enterkeyhint="done"
      placeholder="0"
      aria-label={planner.t.money.ask}
      bind:value={amount}
      {@attach startHere}
      onkeydown={(event) => event.key === 'Escape' && onclose?.()}
    />{#if isSignLast}{sign}{/if}
  </label>
  <button class="btn" disabled={!isReady}>{planner.t.common.save}</button>
</form>

<style>
  form {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  form label {
    display: flex;
    align-items: baseline;
    gap: 4px;
    padding: 2px 16px;
    border-radius: 16px;
    background: var(--row2);
    font: 400 30px var(--serif);
    cursor: text;
  }
  form label input {
    width: 4.2em !important;
    padding: 0 !important;
    border: 0 !important;
    background: none !important;
    box-shadow: none !important;
    font: inherit !important;
    appearance: textfield;
  }
  form label:focus-within {
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent-ink), transparent 45%);
  }
  input::-webkit-inner-spin-button {
    display: none;
  }
</style>
