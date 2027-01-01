<script lang="ts">
  import { untrack } from 'svelte';
  import { PALETTE } from '../../../../life/domain/habits';
  import { newId } from '../../../../life/domain/misc';
  import { withLimit } from '../../../../life/domain/limits';
  import { categoryName } from '../../../../life/domain/originals';
  import { cents } from '../../../../life/domain/rates';
  import type { Budget } from '../../../../life/domain/types';
  import { emojiIn } from '../../../../life/emoji';
  import { usePlanner } from '../../../../life/planner.svelte';
  import EmojiPicker from '../../ui/EmojiPicker.svelte';
  import Modal from '../../ui/Modal.svelte';
  import { pale } from '../parts/colour';
  import { categoriesOf, KINDS, PICTURES } from './budget';
  import MoneyField from './MoneyField.svelte';

  /** `category`: the one that is changed; without it a new one begins. `onadd`: it is there now. */
  let { category, onadd, onclose }: { category?: Budget; onadd?: (id: string) => void; onclose: () => void } = $props();

  const planner = usePlanner();
  const t = $derived(planner.t.money);
  const form = $derived(planner.t.habitForm);
  const begun = untrack(() => category);
  const others = untrack(() => categoriesOf(planner.s.budgets));
  /** As it stands in the field: names of ours are kept in English. */
  const called = untrack(() => (begun ? categoryName(begun, planner.t) : ''));
  let name = $state(called);
  let icon = $state(begun?.icon ?? PICTURES.find((one) => !others.some((other) => other.icon === one)) ?? PICTURES[0]!);
  let c = $state(begun?.c ?? PALETTE[others.length % PALETTE.length]!);
  let max = $state<number | null>(begun?.max || null);

  const emoji = emojiIn(planner.speech.language, PICTURES);
  let finder = $state.raw(emoji.loaded());
  // Without the words every picture can still be picked.
  if (!emoji.loaded()) emoji.load().then((loaded) => (finder = loaded), (error: unknown) => console.warn('life: the words of the emoji did not load', error));

  /** A new one takes its picture from its name until somebody picks another. */
  let isPicked = begun !== undefined;
  const first = untrack(() => icon);
  function suggest() {
    if (!isPicked) icon = finder?.suggest(name, KINDS[planner.kindOf(name) ?? '']) ?? first;
  }
  function pick(one: string) {
    isPicked = true;
    icon = one;
  }
  const colours = begun && !PALETTE.includes(begun.c) ? [begun.c, ...PALETTE] : PALETTE;
  const title = $derived(begun ? planner.t.common.edit : t.newCategory);
  const isReady = $derived(name.trim() !== '' && !planner.locked);

  function save(event: SubmitEvent) {
    event.preventDefault();
    if (!isReady) return;
    const said = name.trim().slice(0, 40);
    const look = { icon, c };
    const limit = Math.max(0, cents(max ?? 0));
    if (begun) planner.upd('budgets', begun.id, (budget) => ({ ...withLimit(budget, limit, planner.month), ...look, ...(said !== called && { name: said }) }));
    else {
      const id = newId();
      planner.add('budgets', withLimit({ id, name: said, ...look, max: 0 }, limit, planner.month));
      onadd?.(id);
    }
    onclose();
  }
  function remove() {
    planner.removeCategory(begun!.id);
    onclose();
  }
</script>

<Modal {onclose} width={400} label={title}>
  <h2>{title}</h2>
  <form onsubmit={save}>
    <div class="flds">
      <div class="named"><i aria-hidden="true" style:background={pale(c)}>{icon}</i>
      <input
        maxlength="40"
        placeholder={planner.t.accounts.name}
        aria-label={planner.t.accounts.name}
        bind:value={name}
        oninput={suggest}
        {@attach (field) => {
          if (begun) return;
          field.autofocus = true;
          field.focus();
        }}
      />
      </div>
      <EmojiPicker value={icon} usual={PICTURES} {finder} label={form.icon} onpick={pick} />
      <div class="picks sw" role="group" aria-label={planner.t.common.colour}>
        {#each colours as one (one)}
          <button type="button" class={{ on: c === one }} aria-label={form.colours[PALETTE.indexOf(one)] ?? planner.t.common.colour} aria-pressed={c === one} style:background={one} onclick={() => (c = one)}></button>
        {/each}
      </div>
      <div class="limit"><small aria-hidden="true">{t.limit}</small><MoneyField label={t.limit} currency={planner.s.currency} bind:value={max} /></div>
    </div>
    <div class="row end">{#if begun}<button type="button" class="btn ghost2" disabled={planner.locked} onclick={remove}>{planner.t.common.delete}</button>{/if}<button class="btn" disabled={!isReady}>{planner.t.common.save}</button></div>
  </form>
</Modal>

<style>
  .named {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .named i {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 14px;
    font: 22px/1 var(--sans, inherit);
    transition: background 0.2s;
  }
  .named input {
    flex: 1;
    min-width: 0;
  }
  /* One row, also with a colour of the old ones before the ten. */
  .sw {
    flex-wrap: nowrap;
    justify-content: space-between;
    gap: 2px;
  }
  .limit {
    display: grid;
    gap: 5px;
  }
  .limit small {
    padding-left: 2px;
    font-size: 13px;
    color: var(--mut);
  }
</style>
