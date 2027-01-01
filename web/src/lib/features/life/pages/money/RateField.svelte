<script lang="ts">
  import { untrack } from 'svelte';
  import type { CurrencyId } from '../../../../life/domain/currencies';
  import { rateOf } from '../../../../life/domain/rates';
  import { usePlanner } from '../../../../life/planner.svelte';

  /** `1 USD = [ 18.76 ] MDL`. Left empty, the rate of the banks is used, which stands there in grey. */
  let { one, other, ondone }: { one: CurrencyId; other: CurrencyId; ondone: () => void } = $props();

  const planner = usePlanner();
  const t = $derived(planner.t.accounts);
  /** Six signs say enough about any money. */
  const short = (rate: number): number => Number(rate.toPrecision(6));
  const own = untrack(() => rateOf(one, other, planner.rates));
  let rate = $state<number | null>(own?.source === 'own' ? short(own.rate) : null);
  const banks = $derived(rateOf(one, other, { own: {}, market: planner.market }));

  function save(event: SubmitEvent) {
    event.preventDefault();
    planner.setOwnRate(one, other, rate);
    ondone();
  }
  const begin = (field: HTMLInputElement) => {
    field.focus();
    field.select();
  };
</script>

<form onsubmit={save}>
  <div class="line">
    <span>1 {one} =</span>
    <input type="number" min="0" step="any" inputmode="decimal" aria-label={t.rate} placeholder={banks ? planner.f.number(short(banks.rate), 6) : ''} bind:value={rate} {@attach begin} />
    <span>{other}</span>
    <button class="btn" disabled={planner.locked}>{planner.t.common.save}</button>
  </div>
  {#if banks}<p>{t.rateHint}</p>{/if}
</form>

<style>
  form {
    margin: 16px 0 12px;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 9px;
  }
  span {
    flex: none;
    color: var(--mut);
  }
  input {
    min-width: 0;
    appearance: textfield;
  }
  input::-webkit-inner-spin-button {
    display: none;
  }
  .btn {
    flex: none;
    margin-left: 4px;
  }
  p {
    margin-top: 8px;
    font-size: 12.5px;
    color: var(--mut);
  }
</style>
