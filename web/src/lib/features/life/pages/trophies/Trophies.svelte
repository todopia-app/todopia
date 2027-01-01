<script lang="ts">
  import Flame from '@lucide/svelte/icons/flame';
  import Snowflake from '@lucide/svelte/icons/snowflake';
  import { parseDay } from '../../../../life/domain/dates';
  import { keepsakeShelf, type Medal } from '../../../../life/domain/keepsakes';
  import { shownStreak } from '../../today/shown-streak';
  import { usePlanner } from '../../../../life/planner.svelte';
  import PageHead from '../../ui/PageHead.svelte';
  import { MEDAL_ICONS } from './medals';

  const MEDALS: { medal: Medal; letter: string }[] = [
    { medal: 'bronze', letter: 'b' },
    { medal: 'silver', letter: 's' },
    { medal: 'gold', letter: 'g' }
  ];
  const letterOf = (medal: Medal): string => MEDALS.find((one) => one.medal === medal)!.letter;

  const planner = usePlanner();
  const t = $derived(planner.t.trophies);
  const moments = $derived(planner.speech.moments);
  const streak = $derived(shownStreak(planner.s));
  const shelf = $derived(keepsakeShelf(planner.s));
  const won = $derived(shelf.filter(({ wonOn }) => wonOn).length);

  const count = (medal: Medal): string => {
    const all = shelf.filter(({ keepsake }) => keepsake.medal === medal);
    return t.medalCount(t.medals[medal], all.filter(({ wonOn }) => wonOn).length, all.length);
  };
</script>

<PageHead eyebrow={t.eyebrow} title={t.title} sub={t.sub(won, shelf.length)} />

<div class="tro">
  <section class="card ts">
    <div>
      <small>{t.inARow}</small>
      <div class="tot"><Flame size={30} strokeWidth={1.5} color="#cf6b45" /><strong>{streak}</strong><span>{t.days(streak)}</span></div>
      <p>{t.covers}</p>
    </div>
    <div class="frz">
      {#each { length: Math.min(3, planner.s.freezes) }, i (i)}<i><Snowflake size={18} /></i>{/each}
      <span><b>{t.daysOff(planner.s.freezes)}</b>{t.earn}</span>
    </div>
  </section>

  <section class="card tsh">
    <div class="ch">
      <h3>{t.eyebrow}</h3>
      <p>{#each MEDALS as { medal, letter } (medal)}<span><i class="dot {letter}"></i>{count(medal)}</span>{/each}</p>
    </div>
    <div class="tg">
      {#each shelf as { keepsake, wonOn }, i (keepsake.id)}
        {const Picture = $derived(MEDAL_ICONS[keepsake.icon] ?? MEDAL_ICONS.sparkles!)}
        <div class={{ no: !wonOn }} style:animation-delay="{i * 28}ms">
          <span class="medal {letterOf(keepsake.medal)}"><Picture size={24} strokeWidth={1.5} /></span>
          <b>{moments.keepsakes[keepsake.id].name}</b>
          <small>{wonOn ? planner.f.date(parseDay(wonOn), { day: 'numeric', month: 'short', year: 'numeric' }) : moments.keepsakes[keepsake.id].how}</small>
        </div>
      {/each}
    </div>
  </section>
</div>

<style>
  .tg div {
    align-content: start;
  }
  @media (max-width: 767px) {
    .tsh .ch {
      flex-direction: column;
      gap: 6px;
    }
    .tg {
      gap: 20px 6px;
    }
  }
</style>
