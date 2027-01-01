<script lang="ts">
  import { usePlanner } from '../../../../life/planner.svelte';
  import type { CurrencyId } from '../../../../life/domain/currencies';

  interface Props {
    value: number | null;
    currency: CurrencyId;
    /** For a screen reader. */
    label: string;
    /** The first field of its form: it takes the focus, with what is in it selected. */
    first?: boolean;
    /** A balance may be below zero. */
    signed?: boolean;
    oninput?: () => void;
  }
  /** An amount with the sign of its currency beside it, where the language puts it. */
  let { value = $bindable(), currency, label, first = false, signed = false, oninput }: Props = $props();

  const f = $derived(usePlanner().f);
  const isSignLast = $derived(f.isSignLast(currency));
  /** `0.00`, or `0,00` */
  const nothing = $derived(f.number(0.25, 2).replace('25', '00'));
  const begin = (field: HTMLInputElement) => {
    if (!first) return;
    // A dialog that opens around it looks for the attribute, and takes its first button otherwise.
    field.autofocus = true;
    field.focus();
    field.select();
  };
</script>

<label class="plain">
  {#if !isSignLast}<span>{f.symbol(currency)}</span>{/if}
  <input class="amt" type="number" min={signed ? undefined : 0} step="any" inputmode={signed ? 'text' : 'decimal'} placeholder={nothing} aria-label={label} bind:value {oninput} {@attach begin} />
  {#if isSignLast}<span>{f.symbol(currency)}</span>{/if}
</label>

<style>
  label {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 5px 15px;
    border: 1px solid var(--line);
    border-radius: 13px;
    cursor: text;
    transition: border 0.2s, box-shadow 0.2s;
  }
  label:focus-within {
    border-color: color-mix(in srgb, var(--accent-ink), transparent 45%);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent-ink), transparent 88%);
  }
  span {
    flex: none;
    font: 400 24px var(--serif);
    color: var(--mut);
  }
  label input {
    min-width: 0;
    margin-left: -3px;
    padding: 0 3px !important;
    border: 0 !important;
    background: none !important;
    box-shadow: none !important;
    appearance: textfield;
  }
  input::-webkit-inner-spin-button {
    display: none;
  }
</style>
