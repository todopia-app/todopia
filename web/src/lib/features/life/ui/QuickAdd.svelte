<script lang="ts">
  import { untrack } from 'svelte';
  import { parseDay } from '../../../life/domain/dates';
  import { priceIn, type CurrencyId } from '../../../life/domain/currency';
  import { readJotsIn, type Jot } from '../../../life/domain/jots';
  import { withoutWords } from '../../../life/words/grammar';
  import { usePlanner } from '../../../life/planner.svelte';
  import { nameOf } from '../pages/money/kinds';
  import Icon from './Icon.svelte';
  import { isEnter } from './keys';
  import Modal from './Modal.svelte';

  /** `initial`: typed while this was still loading. */
  let { initial = '', onclose }: { initial?: string; onclose: () => void } = $props();
  const planner = usePlanner();
  const t = $derived(planner.t.quickAdd);
  const f = $derived(planner.f);

  /** What the coffee of the example costs in dollars. */
  const COFFEE = 4;

  let text = $state(untrack(() => initial));
  const grammar = $derived(planner.speech.capture ?? withoutWords({ plan: t.kinds.event, expense: t.kinds.expense, habit: t.kinds.habit }));
  const signOf = (currency: CurrencyId) => ({ currency, sign: f.symbol(currency) });
  /** A price without a currency is in the money of the account that pays; the signs of the others count as well. */
  const own = $derived.by(() => {
    const { currency } = planner.s;
    const pays = planner.usualAccount({ atHand: true });
    return pays ? { ...signOf(pays.currency), others: [currency, ...planner.accounts.map((account) => account.currency)].map(signOf) } : signOf(currency);
  });
  const jots = $derived(readJotsIn(grammar, text, planner.now(), own).map((jot) => planner.settleJot(jot)));

  const ICONS: Record<Jot['kind'], string> = { task: 'check', event: 'calendar', expense: 'wallet', note: 'note', habit: 'flower' };

  function detail(jot: Jot): string {
    if (jot.kind === 'expense') {
      const account = planner.s.accounts.find(({ id }) => id === jot.from?.account);
      return account && jot.from ? f.money(jot.from.own, account.currency) + f.comma + nameOf(account, planner.t) : f.money(jot.amount, planner.s.currency);
    }
    if (jot.kind !== 'event') return t.kinds[jot.kind];
    const day = f.date(parseDay(jot.date), { weekday: 'short', day: 'numeric', month: 'short' });
    return jot.start === undefined ? day : t.when(day, f.clock(jot.start));
  }

  function add() {
    if (!jots.length) return;
    planner.addJots(jots);
    onclose();
  }

  function addOnEnter(event: KeyboardEvent) {
    if (!isEnter(event) || event.shiftKey) return;
    event.preventDefault();
    add();
  }
</script>

<Modal {onclose} width={560} class="quick" label={t.title}>
  <h2>{t.title}</h2>
  <!-- svelte-ignore a11y_autofocus -->
  <textarea autofocus rows="3" aria-label={t.label} placeholder={t.placeholder(f.money(priceIn(planner.s.currency, COFFEE), planner.s.currency))} bind:value={text} onkeydown={addOnEnter} {@attach (field) => field.setSelectionRange(field.value.length, field.value.length)}></textarea>
  <div class="qlist" aria-live="polite">
    {#each jots as jot, i (i)}
      <div class="qi"><Icon name={ICONS[jot.kind]} size={16} /><b>{jot.title}</b><span>{detail(jot)}</span></div>
    {:else}
      <p class="hint">{t.hint}</p>
    {/each}
  </div>
  <div class="row end"><button class="btn" disabled={!jots.length || planner.locked} onclick={add}>{t.add(jots.length)}</button></div>
</Modal>
