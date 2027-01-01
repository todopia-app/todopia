<script lang="ts">
  import { usePlanner } from '../../../life/planner.svelte';
  import Segmented from '../ui/Segmented.svelte';
  import { MINUTE, PATTERN_NAMES, phaseAt, type PatternName } from './breath';

  const planner = usePlanner();
  const t = $derived(planner.t.breathe);

  let pattern = $state<PatternName>('Calm');
  /** Seconds into the minute; null at rest. */
  let second = $state<number | null>(null);
  const isOn = $derived(second !== null);
  const phase = $derived(second === null ? null : phaseAt(pattern, second));

  /** The lamp is four circles, each a little smaller than the one behind it. */
  const CIRCLES = [0, 1, 2, 3];
  const outer = $derived(phase ? (phase.isFull ? 1 : 0.5) : 0.66);
  const shrink = $derived(phase?.isFull ? 0.17 : 0.1);

  $effect(() => {
    if (!isOn) return;
    const ticking = setInterval(() => {
      second = (second ?? 0) + 1;
      if (second < MINUTE) return;
      second = null;
      planner.finishBreath();
    }, 1000);
    return () => clearInterval(ticking);
  });

  function toggle() {
    second = isOn ? null : 0;
  }
  function choose(next: PatternName) {
    pattern = next;
    second = null;
  }
</script>

<section class={['card breath', { on: isOn }]}>
  <div class="ch">
    <h2>{t.title}</h2>
    {#if second !== null}<p>{t.secondsLeft(MINUTE - second)}</p>{/if}
  </div>
  <button type="button" class="lamp" aria-label={isOn ? t.stop : t.startLabel} disabled={planner.locked} onclick={toggle}>
    {#each CIRCLES as i (i)}
      <i style:transform="scale({outer - i * shrink})" style:transition-duration="{phase?.seconds ?? 1.2}s" style:transition-delay="{i * 0.07}s"></i>
    {/each}
    <b class={{ long: phase && t.phases[phase.word].length > 6 }}>{phase ? t.phases[phase.word] : t.start}{#if phase}<small>{phase.left}</small>{/if}</b>
  </button>
  <span class="sr-only" aria-live="polite">{phase ? t.phases[phase.word] : ''}</span>
  <Segmented label={t.pattern} value={pattern} items={PATTERN_NAMES} names={t.patterns} onchange={choose} />
</section>
