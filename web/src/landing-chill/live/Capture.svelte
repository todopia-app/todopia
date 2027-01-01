<!-- Quick add as a part of the page: the app's own reader and the rows of its window (`ui/QuickAdd.svelte`), which is a dialog there. -->
<script lang="ts">
  import { untrack } from "svelte";
  import Icon from "../../lib/features/life/ui/Icon.svelte";
  import { parseDay } from "../../lib/life/domain/dates";
  import { readJotsIn, type Jot } from "../../lib/life/domain/jots";
  import { usePlanner } from "../../lib/life/planner.svelte";

  let { label, sample }: { label: string; sample: string } = $props();
  const planner = usePlanner();
  const t = $derived(planner.t.quickAdd);
  const f = $derived(planner.f);
  let text = $state(untrack(() => sample));
  const own = $derived({ currency: planner.s.currency, sign: f.symbol(planner.s.currency) });
  const jots = $derived(planner.speech.capture ? readJotsIn(planner.speech.capture, text, planner.now(), own) : []);
  const ICONS: Record<Jot["kind"], string> = { task: "check", event: "calendar", expense: "wallet", note: "note", habit: "flower" };

  function detail(jot: Jot): string {
    if (jot.kind === "expense") return f.money(jot.amount, planner.s.currency);
    if (jot.kind !== "event") return t.kinds[jot.kind];
    const day = f.date(parseDay(jot.date), { weekday: "short", day: "numeric", month: "short" });
    return jot.start === undefined ? day : t.when(day, f.clock(jot.start));
  }
</script>

<section class="card quick">
  <textarea rows={innerWidth < 600 ? 5 : 3} aria-label={label} bind:value={text}></textarea>
  <div class="qlist" aria-live="polite">
    {#each jots as jot, i (i)}
      <div class="qi"><Icon name={ICONS[jot.kind]} size={16} /><b>{jot.title}</b><span>{detail(jot)}</span></div>
    {:else}
      <p class="hint">{t.hint}</p>
    {/each}
  </div>
</section>

<style>
  .quick {
    max-width: 620px;
    margin-inline: auto;
  }
  textarea {
    resize: none;
  }
</style>
