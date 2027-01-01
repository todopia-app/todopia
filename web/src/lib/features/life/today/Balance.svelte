<script lang="ts">
  import { AREA_IDS, AREAS, areaWeek } from '../../../life/domain/areas';
  import { usePlanner } from '../../../life/planner.svelte';

  const planner = usePlanner();
  const t = $derived(planner.t.balance);
  const names = $derived(planner.t.areas);

  const NAMES_AT = 104;
  /** Below this the area that got the least asks for a little attention. */
  const ENOUGH = 0.5;

  const shares = $derived(AREA_IDS.map((area) => areaWeek(planner.s, area, planner.now(), planner.plan.goals)));
  const least = $derived(Math.min(...shares.filter((share) => share !== null)));
  const petals = $derived(
    AREA_IDS.map((area, i) => {
      const share = shares[i] ?? null;
      const turn = (i / AREA_IDS.length) * 360;
      const angle = ((turn - 90) * Math.PI) / 180;
      const x = Math.cos(angle) * NAMES_AT;
      return {
        area,
        turn,
        x: x.toFixed(1),
        y: (Math.sin(angle) * NAMES_AT + 4).toFixed(1),
        anchor: (Math.abs(x) < 20 ? 'middle' : x > 0 ? 'start' : 'end') as 'middle' | 'start' | 'end',
        scale: ((26 + (share ?? 0) * 64) / 90).toFixed(3),
        isIdle: share === null,
        isLeast: share !== null && share === least && least < ENOUGH,
        label: share === null ? t.nothing(names[area]) : t.share(names[area], share)
      };
    })
  );
  const firstLeast = $derived(petals.find(({ isLeast }) => isLeast)?.area);
</script>

<section class="card bal">
  <h2>{t.title}</h2>
  <svg viewBox="-150 -118 300 236" role="group" aria-label={t.label}>
    <circle r="44" class="gd" />
    <circle r="88" class="gd" />
    {#each petals as { area, turn, x, y, anchor, scale, isIdle, label } (area)}
      <!-- Safari takes no name for a link from the title of a drawing. -->
      <a href="/app/area/{area}" class={{ idle: isIdle }} aria-label={label}>
        <title>{label}</title>
        <g transform="rotate({turn})">
          <path class="petal" style:transform="scale({scale})" d="M0 -10C-32 -34 -27 -84 0 -90C27 -84 32 -34 0 -10Z" fill={AREAS[area].c} />
        </g>
        <text {x} {y} aria-hidden="true" text-anchor={anchor} class={{ low: area === firstLeast }}>{names[area]}</text>
      </a>
    {/each}
    <circle r="13" fill="#f2c25a" />
  </svg>
</section>
