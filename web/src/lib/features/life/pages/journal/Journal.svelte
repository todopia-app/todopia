<script lang="ts">
  import Feather from '@lucide/svelte/icons/feather';
  import Heart from '@lucide/svelte/icons/heart';
  import { parseDay } from '../../../../life/domain/dates';
  import { isDone } from '../../../../life/domain/habits';
  import { FACES, journalDays } from '../../../../life/domain/journal';
  import type { Day } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import Moods from '../../today/Moods.svelte';
  import PageHead from '../../ui/PageHead.svelte';
  import Editable from '../parts/Editable.svelte';
  import Turner from '../parts/Turner.svelte';
  import { daysWritten, glimpse, neighbour } from './entries';
  import MoodMonth from './MoodMonth.svelte';

  const planner = usePlanner();
  const t = $derived(planner.t.journal);
  const f = $derived(planner.f);
  const today = $derived(planner.s.today);
  const entries = $derived(journalDays(planner.s));
  const written = $derived(daysWritten(entries));

  /** A day of the past that is being read; null while today is written. */
  let opened = $state<Day | null>(null);
  const day = $derived(opened ?? planner.s.day);
  const past = $derived(opened && opened !== planner.s.day ? entries[opened] : undefined);
  const earlier = $derived(neighbour(entries, day, 'earlier'));

  function open(next: Day | null) {
    opened = next === planner.s.day ? null : next;
  }
  function writeGood(index: number, text: string) {
    planner.writeToday({ good: today.good.map((line, i) => (i === index ? text : line)) });
  }
  function save() {
    const pages = planner.s.habits.find((habit) => habit.id === 'pages');
    if (pages && !isDone(pages)) planner.setHabit(pages.id, { val: pages.goal });
    planner.toast({ icon: 'notebook', ...t.saved });
  }
</script>

<PageHead eyebrow={planner.t.places.journal} title={t.title} sub={written.length ? t.written(written.length) : undefined} />

<div class="jr">
  <section class="card jm">
    <div class="ch">
      <div>
        <small>{past ? t.lookingBack : t.today}</small>
        <h2 class="cap">{t.date(f.date(parseDay(day), { weekday: 'long' }), f.date(parseDay(day), { day: 'numeric', month: 'long' }))}</h2>
      </div>
      <Turner
        what="entry"
        size={16}
        canEarlier={earlier !== null}
        canLater={past !== undefined}
        onearlier={() => open(earlier)}
        onlater={() => open(neighbour(entries, day, 'later'))}
      />
    </div>

    {#if past}
      {const mood = $derived(past.mood)}
      {const good = $derived(past.good.filter((line) => line.trim()))}
      <div class="past">
        {#if mood !== null}<span class="bigm">{FACES[mood]}</span><h3>{planner.t.moods[mood]}</h3>{/if}
        {#if good.length}
          <h4><Heart size={15} />{t.remember}</h4>
          <ol>{#each good as line, i (i)}<li>{line}</li>{/each}</ol>
        {/if}
        {#if past.text.trim()}<p class="txt">{past.text}</p>{/if}
        <button class="btn ghost2" onclick={() => open(null)}>{t.back}</button>
      </div>
    {:else}
      <Editable>
        <h4>{t.feels}</h4>
        <Moods />
        <h4><Heart size={15} />{t.remember}</h4>
        {#each t.prompts as prompt, i (i)}
          <label class="gt3"><i>{i + 1}</i><input placeholder={prompt} aria-label={prompt} value={today.good[i] ?? ''} oninput={(event) => writeGood(i, event.currentTarget.value)} /></label>
        {/each}
        <h4><Feather size={15} />{t.rest}</h4>
        <textarea rows="5" aria-label={t.rest} placeholder={t.start} value={today.text} oninput={(event) => planner.writeToday({ text: event.currentTarget.value })}></textarea>
        <div class="row end"><button class="btn" onclick={save}>{t.save}</button></div>
      </Editable>
    {/if}
  </section>

  <div class="col">
    <MoodMonth {entries} {day} onpick={(picked) => open(picked)} />
    {#if written.length}
    <section class="card rec">
      <h3>{t.recent}</h3>
      {#each written.slice(0, 5) as recent (recent)}
        {const entry = $derived(entries[recent]!)}
        <button onclick={() => open(recent)}>
          <i>{entry.mood === null ? '✏️' : FACES[entry.mood]}</i>
          <span><b class="cap">{f.date(parseDay(recent), { weekday: 'short', day: 'numeric', month: 'short' })}</b><small>{glimpse(entry, t.onlyMood, f.comma)}</small></span>
        </button>
      {/each}
    </section>
    {/if}
  </div>
</div>

<style>
  .txt {
    white-space: pre-line;
  }
</style>
