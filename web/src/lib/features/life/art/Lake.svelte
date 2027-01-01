<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import { seeded } from '../../../life/domain/misc';
  import type { Habit } from '../../../life/domain/types';
  import { mix } from './colour';
  import Flower from './Flower.svelte';
  import Butterfly from './lake/Butterfly.svelte';
  import { landingSpots, plantHabits, type Plant } from './lake/plants';
  import { behindWords, LIGHT_INK, skyAt, skyStyle } from './lake/sky';
  import { useDay } from './day.svelte';
  import { lidPath, useAir } from './air.svelte';
  import Falling from './Falling.svelte';
  import { pauseOffScreen } from './pause';
  import { FAIR, inkUnder, under, type SceneWeather } from './weather';

  interface Props {
    /** Every habit is a wildflower on the shore. */
    habits: Habit[];
    /** The time of day over the valley, 5 to 24. */
    time: number;
    /** A flower was tapped. Without it the flowers are only a picture. */
    onflower?: (habit: Habit) => void;
    /** Begin at first light and let the day come up to `time`. */
    sunrise?: boolean;
    /** The weather outside; without it the sky is fair. */
    weather?: SceneWeather;
    /** Drawn over the valley; gets the time shown while the day moves. `--ink` is the colour that reads on the sky. */
    children?: Snippet<[shown: number]>;
  }
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: Props = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const sky = $derived(skyAt(shown));
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const LAND = ['m1', 'm2', 'h1', 'h2', 'h3', 'h4'] as const;
  const seen = $derived.by(() => {
    const colours = under(sky.colours, now, LAND, sky.night);
    return { ...sky, colours: { ...colours, ink: inkUnder(colours.ink, behindWords(colours), now, LIGHT_INK) } };
  });
  const plants = $derived(plantHabits(habits));
  const spots = $derived(landingSpots(plants));

  const random = seeded(9);
  const scatter = <T,>(count: number, one: () => T): T[] => Array.from({ length: count }, one);
  const tenth = (value: number) => Math.round(value * 10) / 10;
  const stars = scatter(66, () => ({ x: tenth(random() * 1440), y: tenth(14 + random() * 220), r: tenth(0.7 + random() * 1.4), delay: tenth(random() * 5) }));
  const grass = scatter(74, () => ({ x: tenth(random() * 1440), y: tenth(448 + random() * 60), scale: tenth(0.7 + random() * 0.7) }));
  const DAISIES = ['#fff6df', '#f6c66b', '#f2a7b5', '#cdbbe8'];
  const daisies = scatter(46, () => ({ x: tenth(random() * 1440), y: tenth(416 + random() * 40), r: tenth(1.6 + random() * 1.6) }));

  const CLOUDS = [
    { x: 500, y: 196, scale: 0.8, seconds: 52 },
    { x: 1010, y: 92, scale: 0.62, seconds: 64 },
    { x: 196, y: 236, scale: 0.6, seconds: 70 },
    { x: 1290, y: 214, scale: 0.72, seconds: 58 }
  ];
  /** A lid of clouds over the whole sky, a layer over a layer. */
  const LIDS = [
    { path: lidPath({ seed: 21, y: 104, widest: 330 }), seconds: 84, fill: 'color-mix(in srgb, var(--cl), var(--s1) 62%)' },
    { path: lidPath({ seed: 5, y: 66, widest: 290 }), seconds: 66, fill: 'color-mix(in srgb, var(--cl), var(--s1) 34%)' },
    { path: lidPath({ seed: 33, y: 24, widest: 250 }), seconds: 102, fill: 'color-mix(in srgb, var(--cl), var(--s1) 12%)' }
  ];
  const RINGS = [
    { x: 470, y: 344, delay: 0 },
    { x: 640, y: 352, delay: 0.7 },
    { x: 742, y: 376, delay: 1.3 },
    { x: 860, y: 340, delay: 0.4 },
    { x: 930, y: 386, delay: 1.7 },
    { x: 1030, y: 352, delay: 1 },
    { x: 1122, y: 372, delay: 0.2 },
    { x: 1192, y: 346, delay: 1.5 },
    { x: 1310, y: 358, delay: 0.9 },
    { x: 1350, y: 334, delay: 2 }
  ];
  const MIST = [
    { x: 300, y: 318, rx: 560, ry: 34, seconds: 48 },
    { x: 1050, y: 330, rx: 620, ry: 40, seconds: 62 },
    { x: 640, y: 392, rx: 700, ry: 36, seconds: 56 }
  ];
  const SWANS = [
    { x: 872, y: 352, scale: 0.8 },
    { x: 912, y: 362, scale: 1 },
    { x: 838, y: 366, scale: 0.7 }
  ];
  const BIRCHES = [
    { x: 1376, y: 402, scale: 0.94, delay: 0.2 },
    { x: 1414, y: 398, scale: 1.1, delay: 0.6 }
  ];
  const BIRCH_CROWN = [
    { x: 0, y: -150, r: 34, color: '#a9c96b' },
    { x: -26, y: -124, r: 25, color: '#bcd67c' },
    { x: 25, y: -120, r: 27, color: '#94b95e' },
    { x: -8, y: -98, r: 22, color: '#b2cf70' },
    { x: 18, y: -166, r: 20, color: '#c9dd8b' }
  ];
  const CATTAILS = [
    { x: 1204, y: 374 },
    { x: 1224, y: 364 },
    { x: 1245, y: 374 },
    { x: 683, y: 388 },
    { x: 703, y: 383 }
  ];
  const FIREFLIES = [
    { x: 150, y: 400 },
    { x: 330, y: 440 },
    { x: 610, y: 418 },
    { x: 760, y: 452 },
    { x: 1190, y: 430 },
    { x: 1290, y: 400 },
    { x: 900, y: 470 }
  ];

  /** Things that keep their colours by day get darker with the night. Mixed, because Safari has no filters inside a picture. */
  const dim = (color: string, share: number) => `color-mix(in srgb, ${color}, #000 calc(var(--n) * ${share}%))`;
  const snowed = (color: string): string => (now.snow ? `color-mix(in srgb, ${color}, ${mix('#f6f9fd', '#7586ab', sky.night)} ${(now.snow * 60).toFixed(0)}%)` : color);
</script>

{#snippet cloud({ x, y, scale, seconds }: { x: number; y: number; scale: number; seconds: number })}
  <g transform="translate({x} {y}) scale({scale})">
    <g class="cloud" style:animation-duration="{seconds}s">
      <circle cx="-34" r="24" />
      <circle cx="2" cy="-13" r="33" />
      <circle cx="40" cy="1" r="22" />
      <rect x="-58" y="-2" width="120" height="26" rx="13" />
    </g>
  </g>
{/snippet}

{#snippet oak(x: number, y: number, scale: number, hill: 'h3' | 'h4')}
  <g transform="translate({x} {y}) scale({scale})">
    <rect x="-3" y="-20" width="6" height="24" fill="#7a5a48" />
    <g fill="var(--{hill})">
      <circle cy="-40" r="24" />
      <circle cx="-17" cy="-28" r="17" />
      <circle cx="17" cy="-28" r="17" />
    </g>
    <circle cx="-6" cy="-46" r="13" fill="#fff" opacity=".1" />
  </g>
{/snippet}

{#snippet sheep(x: number, y: number, scale: number, looksLeft: boolean)}
  <g transform="translate({x} {y}) scale({looksLeft ? -scale : scale} {scale})">
    <path d="M-9 6V15M-3 7V15M6 7V15M11 6V15" stroke={dim('#4c4450', 40)} stroke-width="2.6" stroke-linecap="round" />
    <g fill={dim('#fffaf0', 40)}>
      <circle cx="-9" r="8" />
      <circle cy="-4" r="9" />
      <circle cx="9" r="8" />
      <rect x="-11" y="-2" width="22" height="10" rx="5" />
    </g>
    <g class="graze">
      <ellipse cx="19" cy="0" rx="6" ry="4.6" fill={dim('#4c4450', 40)} transform="rotate(24 19 0)" />
      <ellipse cx="14.5" cy="-3.5" rx="3.4" ry="1.7" fill={dim('#4c4450', 40)} />
    </g>
  </g>
{/snippet}

{#snippet flower({ habit, x, y, scale, isOpen, growth, delay }: Plant)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-32" y="-135" width="64" height="140" fill="transparent" />
      <Flower type={habit.flower} color={habit.c} bloom={isOpen} {growth} {delay} />
    </g>
  </g>
{/snippet}

<div class="lake" style={skyStyle(seen)}>
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-sky" x2="0" y2="1">
        <stop stop-color="var(--s1)" />
        <stop offset=".4" stop-color="var(--s2)" />
        <stop offset=".68" stop-color="var(--s3)" />
      </linearGradient>
      <radialGradient id="{id}-glow">
        <stop stop-color="#fff1c4" stop-opacity=".9" />
        <stop offset="1" stop-color="#fff1c4" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-mist">
        <stop stop-color={mix('#ffffff', '#8c98b8', sky.night)} stop-opacity=".92" />
        <stop offset="1" stop-color={mix('#ffffff', '#8c98b8', sky.night)} stop-opacity="0" />
      </radialGradient>
      <linearGradient id="{id}-water" x2="0" y2="1">
        <stop stop-color="var(--w1)" />
        <stop offset="1" stop-color="var(--w2)" />
      </linearGradient>
      <linearGradient id="{id}-front" x2="0" y2="1">
        <stop stop-color="var(--h3)" />
        <stop offset="1" stop-color="var(--h4)" />
      </linearGradient>
    </defs>

    <!-- Sky -->
    <rect width="1440" height="510" fill="url(#{id}-sky)" />
    {#if sky.night > 0.3}
      <g opacity={Math.min(1, (sky.night - 0.3) * 1.4) * air.open}>
        {#each stars as { x, y, r, delay }, i (i)}
          <circle class="tw" cx={x} cy={y} {r} fill="#fff" style:animation-delay="{-delay}s" />
        {/each}
      </g>
    {/if}
    <g class="sunpos" opacity={air.open}>
      <circle r="170" fill="url(#{id}-glow)" />
      {#if sky.isDay}
        <circle r="42" fill="#ffd873" />
      {:else}
        <path d="M9 -31A33 33 0 1 0 31 10A27 27 0 1 1 9 -31Z" fill="#fbf3dc" />
      {/if}
    </g>
    {#if air.closed < 1}<g opacity={1 - air.closed}>{#each CLOUDS as one (one.x)}{@render cloud(one)}{/each}</g>{/if}
    {#if air.closed > 0}
      <g opacity={air.closed} transform="translate(0 {(air.closed - 1) * 70})">
        {#each LIDS as { path, seconds, fill } (seconds)}<path class="lid" d={path} {fill} style:animation-duration="{seconds}s" />{/each}
      </g>
    {/if}
    {#if now.thunder > 0.5}<path class="bolt" d="M1090 96L1064 168H1086L1058 246L1116 152H1092L1118 96Z" fill="#fff3c9" />{/if}

    <!-- Mountains and water -->
    <path d="M-20 322L40 300Q120 276 210 292T380 288T560 306T760 298T940 280T1120 292T1300 276T1460 296V330H-20Z" fill="var(--m1)" />
    <path d="M-20 324Q90 300 240 312T520 316T700 322H-20ZM1010 322Q1120 304 1260 308T1460 300V324H1010Z" fill="var(--m2)" />
    <rect y="318" width="1440" height="130" fill="url(#{id}-water)" />
    <g class="path0" style:opacity={0.6 * air.open} stroke="#fff6d8" stroke-linecap="round" stroke-width="3">
      <path d="M-36 326h72M-24 336h48M-44 347h70M-14 358h52M-34 370h60M-20 383h34" />
    </g>
    <g class="flow" stroke="#fff" stroke-linecap="round" stroke-width="2.2">
      <path d="M420 336h40M560 352h56M700 334h30M820 372h64M930 344h42M1060 362h50M1180 338h36M1270 380h58M640 384h36M1000 392h44M1130 402h60" />
    </g>
    <g transform="translate(560 330)">
      <ellipse cy="3" rx="58" ry="4" fill="#fff" opacity=".25" />
      <path d="M-52 2Q-26 -14 4 -11T54 2Z" fill="var(--h3)" />
      {@render oak(-14, -8, 0.5, 'h4')}
      {@render oak(8, -9, 0.64, 'h3')}
      {@render oak(28, -6, 0.44, 'h4')}
    </g>
    {#each SWANS as { x, y, scale }, i (x)}
      <g transform="translate({x} {y}) scale({scale})">
        <g class="swan" style:animation-delay="{-i * 2.1}s">
          <path d="M-14 0Q-18 -9 -6 -10Q4 -11 11 -5Q14 0 8 3H-8Q-13 3 -14 0Z" fill="#fff" />
          <path d="M9 -3Q16 -8 12 -15Q11 -21 16 -21" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" />
          <path d="M16 -22l6 2l-6 2Z" fill="#e59a5c" />
        </g>
      </g>
    {/each}

    {#if now.rain > 0.05}
      <g opacity={now.rain} fill="none" stroke="#fff" stroke-width="1.4">
        {#each RINGS as { x, y, delay } (x)}<ellipse class="ring0" cx={x} cy={y} rx="13" ry="3.6" style:animation-delay="{-delay}s" />{/each}
      </g>
    {/if}

    <!-- The far shore: sheep, the jetty and the boat -->
    <path d="M-10 344Q150 322 300 346T560 398T860 424H-10Z" fill="var(--h1)" />
    {@render oak(36, 346, 0.8, 'h3')}
    {@render oak(76, 344, 0.6, 'h4')}
    {@render sheep(206, 352, 0.9, false)}
    {@render sheep(252, 358, 1.02, true)}
    <g transform="translate(1086 404)">
      <path d="M-92 -20V6M-50 -14V14M-6 -8V22M40 0V34" stroke={dim('#8a6a55', 50)} stroke-width="6" stroke-linecap="round" />
      <path d="M-100 -24L-88 -32L92 6L78 18Z" fill={dim('#c49a78', 50)} />
      <path d="M-70 -28l-10 9M-40 -21l-11 9M-10 -15l-11 9M20 -8l-11 10M50 -2l-11 10" stroke={dim('#a47d5f', 50)} stroke-width="2" />
    </g>
    <g transform="translate(958 400)">
      <g class="rowb">
        <path d="M-40 -5H40Q34 11 20 11H-20Q-34 11 -40 -5Z" fill="#d9776a" />
        <path d="M-40 -5H40L38 0H-38Z" fill="#fff1df" />
        <path d="M-12 -5v7M12 -5v7" stroke="#b3584c" stroke-width="4" />
      </g>
    </g>

    {#if now.fog > 0.05}
      <g opacity={now.fog}>
        {#each MIST as { x, y, rx, ry, seconds } (x)}<ellipse class="mist" cx={x} cy={y} {rx} {ry} fill="url(#{id}-mist)" style:animation-duration="{seconds}s" />{/each}
      </g>
    {/if}

    <!-- The bank where the habits grow -->
    <path d="M-10 398Q220 372 470 408T900 436T1150 424T1450 384V520H-10Z" fill="var(--h2)" />
    {#each BIRCHES as { x, y, scale, delay } (x)}
      <g transform="translate({x} {y}) scale({scale})">
        <path d="M-5 4L-3 -128H4L6 4Z" fill="#f4ede2" />
        <path d="M-4 -18h6M0 -42h5M-3 -66h5M0 -88h4M-2 -108h4" stroke="#5e5560" stroke-width="3" />
        <g class="sway" style:--d="{delay}s">
          {#each BIRCH_CROWN as { x: cx, y: cy, r, color } (color)}
            <circle {cx} {cy} {r} fill={snowed(dim(color, 55))} />
          {/each}
        </g>
      </g>
    {/each}
    <g stroke={dim('#7f9a58', 40)} stroke-width="3" stroke-linecap="round" fill="none">
      <path d="M1212 416q-2 -24 -8 -40M1222 414q0 -28 2 -48M1234 413q3 -24 10 -38M690 420q-2 -18 -7 -30M700 421q1 -22 3 -36" />
    </g>
    {#each CATTAILS as { x, y } (x)}<rect x={x - 3} y={y - 10} width="6" height="16" rx="3" fill="#8a5f45" />{/each}
    {#each daisies as { x, y, r }, i (i)}<circle cx={x} cy={y} {r} fill={DAISIES[i % 4]} opacity=".85" />{/each}
    {#each plants as plant (plant.habit.id)}{#if plant.isBack}{@render flower(plant)}{/if}{/each}

    <path d="M-10 452Q240 424 560 446T1120 462Q1300 458 1450 440V520H-10Z" fill="url(#{id}-front)" />
    <g stroke="#fff" opacity=".2" stroke-width="1.6" stroke-linecap="round" fill="none">
      {#each grass as { x, y, scale }, i (i)}
        <path transform="translate({x} {y}) scale({scale})" d="M-6 0Q-7 -7 -10 -11M0 0Q0 -10 -2 -16M5 0Q7 -8 11 -12" />
      {/each}
    </g>
    {#each plants as plant (plant.habit.id)}{#if !plant.isBack}{@render flower(plant)}{/if}{/each}
    <Butterfly {spots} calls={sky.night < 0.5 && !air.isWet} />

    {#if sky.night > 0}
      <rect width="1440" height="510" fill="#101a44" opacity={sky.night * 0.14} pointer-events="none" />
      <g opacity={air.isWet ? 0 : sky.night}>
        {#each FIREFLIES as { x, y }, i (x)}
          <circle class="ff" style:animation-delay="{-i * 1.3}s" cx={x} cy={y} r="3.2" fill="#ffe88e" />
        {/each}
      </g>
    {/if}
  </svg>
  <Falling weather={now} night={sky.night} />
  {@render children?.(shown)}
</div>

<style>
  .cloud {
    fill: var(--cl);
  }
  .lid,
  .mist {
    animation: pp-drift 60s ease-in-out infinite alternate;
  }
  .ring0 {
    transform-box: fill-box;
    transform-origin: center;
    animation: spread 2.2s ease-out infinite;
  }
  .bolt {
    opacity: 0;
    animation: strike 13s linear infinite;
  }
  @keyframes spread {
    from {
      transform: scale(0.1);
      opacity: 0.9;
    }
    80%,
    to {
      transform: scale(1);
      opacity: 0;
    }
  }
  @keyframes strike {
    0%,
    61.4%,
    67%,
    100% {
      opacity: 0;
    }
    62%,
    65% {
      opacity: 0.95;
    }
    63.5% {
      opacity: 0.3;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ring0,
    .bolt {
      animation: none;
      opacity: 0;
    }
  }
</style>
