<script module lang="ts">
  import Mini from "./Mini.svelte";

  export { Mini };
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { seeded } from "../../../../life/domain/misc";
  import { useAir } from "../../art/air.svelte";
  import { mix } from "../../art/colour";
  import { lookStyle, useDay } from "../../art/day.svelte";
  import Falling from "../../art/Falling.svelte";
  import { plantHabits, type Plant } from "../../art/lake/plants";
  import { pauseOffScreen } from "../../art/pause";
  import { FAIR, under } from "../../art/weather";
  import type { SceneProps } from "../../look.svelte";
  import Arch from "./Arch.svelte";
  import Creature from "./Creature.svelte";
  import { lagoonAt, REEF, sunAt } from "./hours";
  import { coral, mound, plates } from "./Growth.svelte";
  import { FAN, rock, THICKET } from "./reef";
  import Turtle from "./Turtle.svelte";
  import { net, PRICKS, RIPPLES, SCHOOL, SHAFTS, waves } from "./water";

  // On the floor of a lagoon: waves of light overhead, an arch with a coral garden, a turtle on its way. The habits are
  // the living things on the sand; they open when they are done.
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const clear = $derived(lagoonAt(shown));
  /** Nothing is white with snow down here, and under clouds a lagoon is still a lagoon: it takes half of their grey. */
  const look = $derived({ ...clear, colours: under(clear.colours, { ...now, cover: now.cover * 0.55, rain: now.rain * 0.4, snow: 0 }, REEF, clear.night) });
  const sun = $derived(sunAt(shown));
  const plants = $derived(plantHabits(habits));
  const night = $derived(look.night);

  const random = seeded(8);
  const tenth = (value: number) => Math.round(value * 10) / 10;
  const [CRESTS, MORE_CRESTS, TROUGHS] = [waves(64, 3), waves(56, 9), waves(46, 14)];
  const [NET, SECOND_NET] = [net(404, 516, 4), net(402, 520, 19, 78)];
  const NEAR_ROCK = rock([[1250, 446], [1268, 420], [1296, 408], [1306, 382], [1340, 366], [1366, 372], [1394, 346], [1450, 338], [1456, 452], [1380, 458], [1300, 456]], 21, 0.14);
  const NEAR_SHADE = rock([[1292, 452], [1312, 426], [1340, 418], [1356, 396], [1392, 398], [1412, 374], [1452, 370], [1456, 456], [1360, 460]], 22, 0.14);
  const FLOOR = "M-10 412C160 398 320 408 500 414S820 402 980 410S1280 420 1450 402V512H-10Z";
  const BUBBLES = [
    { x: 842, y: 398, r: 3.4, seconds: 11, late: 0 },
    { x: 850, y: 398, r: 2.1, seconds: 13, late: -4 },
    { x: 838, y: 398, r: 1.6, seconds: 12, late: -7.5 },
    { x: 1330, y: 340, r: 4, seconds: 14, late: -3 },
    { x: 1322, y: 340, r: 2.3, seconds: 12.5, late: -9 },
  ];
  const SPARKS = Array.from({ length: 30 }, () => ({ x: tenth(random() * 1440), y: tenth(200 + random() * 230), r: tenth(0.9 + random() * 1.4), delay: tenth(random() * 6) }));
  const JELLIES = [
    { x: 540, y: 292, scale: 1, seconds: 31, late: 0 },
    { x: 1030, y: 366, scale: 0.42, seconds: 37, late: -9 },
    { x: 214, y: 306, scale: 0.6, seconds: 41, late: -17 },
  ];
</script>

{#snippet plant({ habit, x, scale, isOpen, growth, delay }: Plant, y: number)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-36" y="-96" width="72" height="104" fill="transparent" />
      <Creature type={habit.flower} color={habit.c} share={Math.min(1, habit.val / habit.goal)} {isOpen} {growth} {delay} />
    </g>
  </g>
{/snippet}

<div class="lake" style="{lookStyle(look)};--murk:color-mix(in srgb, var(--w2), var(--w1) 35%)">
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-water" x2="0" y2="1"><stop stop-color="var(--w1)" /><stop offset=".26" stop-color="color-mix(in srgb, var(--w1), var(--w2) 45%)" /><stop offset=".56" stop-color="color-mix(in srgb, var(--w2), var(--w3) 12%)" /><stop offset="1" stop-color="var(--w3)" /></linearGradient>
      <radialGradient id="{id}-deep"><stop stop-color="var(--w3)" stop-opacity=".5" /><stop offset="1" stop-color="var(--w3)" stop-opacity="0" /></radialGradient>
      <radialGradient id="{id}-window"><stop stop-color="var(--surf)" stop-opacity=".95" /><stop offset=".3" stop-color="var(--surf)" stop-opacity=".5" /><stop offset="1" stop-color="var(--surf)" stop-opacity="0" /></radialGradient>
      <linearGradient id="{id}-shaft" x2="0" y2="1"><stop stop-color="var(--surf)" stop-opacity=".8" /><stop offset=".5" stop-color="var(--surf)" stop-opacity=".28" /><stop offset="1" stop-color="var(--surf)" stop-opacity="0" /></linearGradient>
      <linearGradient id="{id}-crest" gradientUnits="userSpaceOnUse" x2="1440" y2="0"><stop stop-color="var(--surf)" stop-opacity={0.32 - night * 0.18} /><stop offset=".38" stop-color="var(--surf)" stop-opacity={0.45 - night * 0.25} /><stop offset=".5" stop-color="var(--surf)" stop-opacity=".95" /><stop offset="1" stop-color="var(--surf)" stop-opacity=".8" /></linearGradient>
      <linearGradient id="{id}-sand" x2="0" y2="1"><stop stop-color="var(--sand1)" /><stop offset=".45" stop-color="color-mix(in srgb, var(--sand1), var(--sand2) 74%)" /><stop offset="1" stop-color="var(--sand2)" /></linearGradient>
      <linearGradient id="{id}-haze" x2="0" y2="1"><stop stop-color="var(--w3)" stop-opacity="0" /><stop offset="1" stop-color="var(--w3)" stop-opacity=".42" /></linearGradient>
      <radialGradient id="{id}-jelly" cy=".2"><stop stop-color="#e6fff8" stop-opacity=".95" /><stop offset=".6" stop-color="#8ff0e0" stop-opacity=".6" /><stop offset="1" stop-color="#7fb8f5" stop-opacity=".35" /></radialGradient>
      <radialGradient id="{id}-lamp"><stop stop-color="#a5fff0" stop-opacity=".5" /><stop offset="1" stop-color="#a5fff0" stop-opacity="0" /></radialGradient>
      <linearGradient id="{id}-murk" x2="0" y2="1"><stop offset=".08" stop-color="var(--murk)" stop-opacity="0" /><stop offset=".62" stop-color="var(--murk)" stop-opacity=".66" /><stop offset="1" stop-color="var(--murk)" stop-opacity=".84" /></linearGradient>
      <clipPath id="{id}-floor"><path d={FLOOR} /></clipPath>
    </defs>

    <!-- The water, and the waves seen from below -->
    <rect width="1440" height="430" fill="url(#{id}-water)" />
    <ellipse cx="600" cy="430" rx="900" ry="250" fill="url(#{id}-deep)" />
    <path class="mi-wave" style:animation-delay="-2s" d={TROUGHS} fill="var(--w2)" opacity=".5" />
    <path class="mi-wave" d={CRESTS} fill="url(#{id}-crest)" />
    <path class="mi-wave mi-back" d={MORE_CRESTS} fill="url(#{id}-crest)" />
    <g class="mi-sun" style:--x="{sun.x.toFixed(1)}px">
      <ellipse rx={sun.isSun ? 330 : 210} ry={sun.isSun ? 150 : 100} cy="14" fill="url(#{id}-window)" opacity={(0.35 + sun.high * 0.6) * (0.45 + air.open * 0.55)} />
      {#each SHAFTS as { d, bright, seconds }, i (i)}
        <path class="mi-shaft" {d} fill="url(#{id}-shaft)" style:--bright={bright * (0.4 + sun.high * 0.6) * (1 - night * 0.62) * air.open} style:animation-duration="{seconds}s" style:animation-delay="{-i * 3.1}s" />
      {/each}
      <!-- The disc breaks in the waves -->
      <g opacity={air.open} fill={sun.isSun ? "color-mix(in srgb, var(--surf), #fffbe0 60%)" : "#eafcff"} transform="translate(0 30) scale({sun.isSun ? 1.2 : 0.8})">
        <path class="mi-disc" d="M-44 0C-40 -14 -18 -20 4 -18C26 -18 46 -10 44 1C42 13 20 17 -2 17C-24 18 -46 12 -44 0Z" />
        <path class="mi-disc mi-back" d="M-62 5C-50 1 -34 3 -30 7C-36 11 -54 11 -62 5ZM34 -10C46 -14 60 -10 64 -5C56 -1 40 -3 34 -10ZM22 17C34 13 50 15 54 19C46 23 28 23 22 17ZM-40 -14C-34 -19 -22 -20 -18 -17C-22 -13 -34 -11 -40 -14Z" opacity=".85" />
      </g>
    </g>

    {#if now.rain > 0.02}
      <!-- Every drop pricks the surface and pushes a little air under it -->
      <g opacity={Math.min(1, now.rain * 1.3)} stroke={night > 0.3 ? "var(--surf)" : "color-mix(in srgb, var(--w3), var(--near2) 40%)"}>
        {#each PRICKS as { x, y, size, late }, i (i)}
          <g class="mi-prick" style:animation-delay="{late}s"><ellipse cx={x} cy={y} rx={size * 15} ry={size * 4.2} fill="none" stroke-width={0.8 + size} /></g>
          <path class="mi-air" style:animation-delay="{late}s" d="M{x} {y + 6}v{size * 9}M{x - size * 4} {y + 5}v{size * 4}M{x + size * 5} {y + 7}v{size * 5}" stroke-width={size * 2.6} stroke-dasharray="0 {size * 5}" stroke-linecap="round" />
        {/each}
      </g>
    {/if}

    <!-- A ray, far off -->
    <g class="mi-ray"><g class="mi-flap"><path d="M0 -5C-10 -8 -26 -14 -44 -2C-28 -2 -16 4 -6 6L0 9L6 6C16 4 28 -2 44 -2C26 -14 10 -8 0 -5ZM-1 8L1 8L2 34L0 40Z" fill="color-mix(in srgb, var(--far), var(--w3) 55%)" /></g></g>
    <!-- Reefs in the haze -->
    <path d="M-10 430V352C20 336 60 344 84 356C104 334 142 332 164 350C190 356 206 372 236 376C262 366 292 372 312 386C346 384 396 402 470 416V430Z" fill="var(--far)" opacity=".5" />
    <path d="M560 430C590 412 620 404 650 392C672 376 706 380 724 392C752 396 780 410 820 416V430ZM1220 430C1240 380 1262 350 1300 338C1340 326 1400 332 1450 318V430Z" fill="var(--far)" opacity=".7" />

    <!-- Fish that turn together -->
    <g class="mi-school"><g transform="translate(1034 336)">
      {#each SCHOOL as { x, y, scale, late }, i (i)}
        <g transform="translate({x} {y}) scale({scale})"><g class="mi-fish" style:--late="{late}s">
          <path d="M-13 0C-8 -5 2 -6 8 -1L14 -5.500L12.500 0L14 5.500L8 1C2 6 -8 5 -13 0Z" fill="color-mix(in srgb, var(--arch3), var(--w3) 20%)" /><path class="mi-flash" d="M-12 0C-7 -4 2 -4.500 8 -.5C2 1.500 -6 2 -12 0Z" fill="var(--fish)" />
        </g></g>
      {/each}
    </g></g>
    <Arch />
    <rect y="250" width="1440" height="180" fill="url(#{id}-haze)" />
    {#if now.fog > 0.02}<rect width="1440" height="430" fill="url(#{id}-murk)" opacity={now.fog} />{/if}
    {#each BUBBLES as { x, y, r, seconds, late }, i (i)}
      <g transform="translate({x} {y})"><g class="mi-bubble" style:animation-duration="{seconds}s" style:animation-delay="{late}s"><circle {r} fill="var(--surf)" opacity=".34" /><path d="M{-r * 0.6} {-r * 0.1}a{r * 0.7} {r * 0.7} 0 0 1 {r * 0.6} {-r * 0.55}" fill="none" stroke="var(--surf)" stroke-width="1" stroke-linecap="round" /></g></g>
    {/each}

    <!-- White sand and the nets of light on it -->
    <path d={FLOOR} fill="url(#{id}-sand)" />
    <path d={RIPPLES} fill="var(--sandD)" opacity=".6" />
    <g fill="var(--surf)" fill-rule="evenodd" clip-path="url(#{id}-floor)" opacity={(0.9 - night * 0.62) * (0.16 + air.open * 0.84)}><path class="mi-net" d={NET} /><path class="mi-net mi-back" d={SECOND_NET} /></g>

    <!-- The turtle -->
    <g class="mi-way"><g class="mi-arc"><g transform="scale(.94)"><Turtle /></g></g></g>

    <!-- The reef close by, on the right -->
    {@render coral(FAN, 1408, 350, 1.7, "color-mix(in srgb, var(--rose), var(--near2) 22%)", -10)}
    {@render coral(THICKET, 1338, 376, 1.1, "color-mix(in srgb, var(--coral), var(--near1) 12%)", -12)}
    <path d={NEAR_ROCK} fill="var(--near1)" /><path d={NEAR_SHADE} fill="var(--near2)" />
    {@render plates(1404, 364, 1.1, "color-mix(in srgb, var(--weed), var(--near1) 30%)")}
    {@render mound(1302, 414, 26, "color-mix(in srgb, var(--rose), var(--near1) 30%)")}

    {#if night > 0.35}
      <g opacity={(night - 0.35) * 1.5}>
        {#each SPARKS as { x, y, r, delay }, i (i)}<circle class="tw" cx={x} cy={y} {r} fill="#9ffbe9" style:animation-delay="{-delay}s" />{/each}
        {#each JELLIES as { x, y, scale, seconds, late } (x)}
          <g transform="translate({x} {y}) scale({scale})"><g class="mi-drift" style:animation-duration="{seconds}s" style:animation-delay="{late}s">
            <circle r="74" fill="url(#{id}-lamp)" />
            <g class="mi-trail" fill="none" stroke="#b5fff2" stroke-linecap="round"><path d="M-16 2C-22 22 -10 34 -17 58M0 4C6 26 -6 42 2 74M16 2C22 20 10 36 18 56" stroke-width="1.500" opacity=".6" /><path d="M-7 3C-12 16 -2 26 -8 42M8 3C12 18 3 26 9 44" stroke-width="4" opacity=".34" /></g>
            <path class="mi-bell" d="M-27 3C-28 -18 -14 -31 0 -31S28 -18 27 3Q22 -2 18 4Q13 -1 9 5Q4 0 0 5Q-4 0 -9 5Q-13 -1 -18 4Q-22 -2 -27 3Z" fill="url(#{id}-jelly)" />
          </g></g>
        {/each}
      </g>
    {/if}
    {#if now.thunder > 0.5}<rect class="mi-strike" width="1440" height="430" fill="url(#{id}-shaft)" />{/if}
    {#each plants as one (one.habit.id)}{#if one.isBack}{@render plant(one, 452)}{/if}{/each}
    {#each plants as one (one.habit.id)}{#if !one.isBack}{@render plant(one, 498)}{/if}{/each}
  </svg>
  <!-- Snow melts on the surface; what sinks slowly on a winter's day is the snow of the sea itself -->
  <Falling weather={{ ...now, rain: 0, snow: now.snow * 0.75, thunder: 0 }} night={clear.night} snow={mix("#ffffff", "#a9d3dc", clear.night)} pace={3.4} />
  {@render children?.(shown)}
</div>

<style>
  .mi-sun {
    transform: translateX(var(--x));
  }
  .mi-wave {
    animation: mi-wave 6.7s ease-in-out infinite alternate;
  }
  .mi-back {
    animation-duration: 8.3s;
    animation-direction: alternate-reverse;
  }
  .mi-disc {
    animation: mi-disc 3.1s ease-in-out infinite alternate;
  }
  .mi-disc.mi-back {
    animation-duration: 2.3s;
  }
  .mi-shaft {
    opacity: var(--bright);
    transform-origin: 0 -20px;
    animation: mi-shaft 13s ease-in-out infinite alternate;
  }
  .mi-net {
    animation: mi-net 7.9s ease-in-out infinite alternate;
  }
  .mi-net.mi-back {
    animation-duration: 6.1s;
  }
  .mi-way {
    animation: mi-way 92s linear -44s infinite;
  }
  .mi-arc {
    animation: mi-arc 23s ease-in-out -4s infinite alternate;
  }
  .mi-ray {
    animation: mi-ray 113s linear -78s infinite;
  }
  .mi-flap {
    animation: mi-flap 3.4s ease-in-out infinite alternate;
  }
  .mi-school {
    animation: mi-school 26s ease-in-out infinite;
  }
  .mi-fish {
    animation: mi-turn 26s linear var(--late) infinite;
  }
  .mi-flash {
    animation: mi-flash 26s linear var(--late) infinite;
  }
  .mi-bubble {
    animation: mi-bubble 11s linear infinite;
  }
  .mi-drift {
    animation: mi-drift 31s ease-in-out infinite alternate;
  }
  .mi-bell {
    transform-origin: 0 -14px;
    animation: mi-bell 3.7s ease-in-out infinite;
  }
  .mi-trail {
    transform-origin: 0 0;
    animation: mi-trail 3.7s ease-in-out infinite;
  }
  .mi-prick {
    transform-box: fill-box;
    transform-origin: center;
    animation: mi-prick 1.9s ease-out infinite;
  }
  .mi-air {
    animation: mi-air 1.9s ease-out infinite;
  }
  .mi-strike {
    opacity: 0;
    animation: mi-strike 13s linear infinite;
  }
  @keyframes mi-prick {
    from {
      transform: scale(0.1);
      opacity: 1;
    }
    70%,
    to {
      transform: scale(1);
      opacity: 0;
    }
  }
  @keyframes mi-air {
    from {
      transform: translateY(-6px);
      opacity: 0;
    }
    18% {
      transform: translateY(9px);
      opacity: 0.9;
    }
    75%,
    to {
      transform: translateY(1px);
      opacity: 0;
    }
  }
  /* Lightning reaches the floor as light only. */
  @keyframes mi-strike {
    0%,
    61%,
    68%,
    100% {
      opacity: 0;
    }
    62% {
      opacity: 0.75;
    }
    63.5% {
      opacity: 0.15;
    }
    65% {
      opacity: 0.5;
    }
  }
  @keyframes mi-wave {
    from {
      opacity: 0.55;
      transform: translate(-10px, -1px);
    }
    to {
      opacity: 1;
      transform: translate(12px, 2px);
    }
  }
  @keyframes mi-disc {
    from {
      transform: translateX(-4px) scale(1.06, 0.9);
    }
    to {
      transform: translateX(4px) scale(0.93, 1.1);
    }
  }
  @keyframes mi-shaft {
    from {
      opacity: calc(var(--bright) * 0.5);
      transform: rotate(-2.4deg);
    }
    to {
      opacity: var(--bright);
      transform: rotate(2.6deg);
    }
  }
  @keyframes mi-net {
    from {
      opacity: 0.35;
      transform: translate(-9px, -1px) scale(1.01);
    }
    to {
      opacity: 0.85;
      transform: translate(9px, 2px);
    }
  }
  @keyframes mi-way {
    from {
      transform: translateX(1600px);
    }
    to {
      transform: translateX(-160px);
    }
  }
  @keyframes mi-arc {
    from {
      transform: translateY(292px) rotate(5deg);
    }
    to {
      transform: translateY(216px) rotate(-3deg);
    }
  }
  /* It crosses in a quarter of the time and is away for the rest. */
  @keyframes mi-ray {
    from {
      transform: translate(1180px, 222px) scale(0.7);
    }
    32% {
      transform: translate(520px, 186px) scale(0.85);
      opacity: 1;
    }
    38%,
    to {
      transform: translate(420px, 180px) scale(0.88);
      opacity: 0;
    }
  }
  @keyframes mi-flap {
    from {
      transform: scaleY(1);
    }
    to {
      transform: scaleY(-0.5);
    }
  }
  @keyframes mi-school {
    0%,
    100% {
      transform: translate(64px, 6px);
    }
    47% {
      transform: translate(-150px, -22px);
    }
    53% {
      transform: translate(-150px, -16px);
    }
  }
  @keyframes mi-turn {
    0%,
    46% {
      transform: none;
    }
    49%,
    96% {
      transform: scaleX(-1);
    }
    99%,
    100% {
      transform: none;
    }
  }
  @keyframes mi-flash {
    0%,
    44%,
    52%,
    94%,
    100% {
      opacity: 0.25;
    }
    47.5%,
    97.5% {
      opacity: 1;
    }
  }
  @keyframes mi-bubble {
    0% {
      transform: none;
      opacity: 0;
    }
    6% {
      opacity: 1;
    }
    30% {
      transform: translate(6px, -90px);
    }
    60% {
      transform: translate(-5px, -190px);
    }
    94% {
      opacity: 1;
    }
    100% {
      transform: translate(4px, -330px) scale(1.5);
      opacity: 0;
    }
  }
  @keyframes mi-drift {
    from {
      transform: translate(-20px, 22px) rotate(-6deg);
    }
    to {
      transform: translate(26px, -30px) rotate(8deg);
    }
  }
  @keyframes mi-bell {
    0%,
    100% {
      transform: scale(1);
    }
    30% {
      transform: scale(0.84, 1.1);
    }
    60% {
      transform: scale(1.05, 0.95);
    }
  }
  @keyframes mi-trail {
    0%,
    100% {
      transform: none;
    }
    36% {
      transform: scale(0.86, 1.08) rotate(2deg);
    }
  }
  :global([data-resting])
    :is(.mi-wave, .mi-disc, .mi-shaft, .mi-net, .mi-way, .mi-arc, .mi-ray, .mi-flap, .mi-school, .mi-fish, .mi-flash, .mi-bubble, .mi-drift, .mi-bell, .mi-trail, .mi-prick, .mi-air, .mi-strike) {
    animation-play-state: paused;
  }
  @media (prefers-reduced-motion: reduce) {
    .mi-wave,
    .mi-disc,
    .mi-shaft,
    .mi-net,
    .mi-flap,
    .mi-school,
    .mi-fish,
    .mi-flash,
    .mi-drift,
    .mi-bell,
    .mi-trail {
      animation: none;
    }
    .mi-prick {
      animation: none;
      opacity: 0.6;
    }
    .mi-strike {
      animation: none;
    }
    .mi-ray,
    .mi-air,
    .mi-bubble {
      display: none;
    }
    .mi-way {
      animation: none;
      transform: translateX(690px);
    }
    .mi-arc {
      animation: none;
      transform: translateY(244px);
    }
  }
</style>
