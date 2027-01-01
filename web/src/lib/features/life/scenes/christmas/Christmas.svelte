<script module lang="ts">
  import Mini from "./Mini.svelte";

  export { Mini };
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { seeded } from "../../../../life/domain/misc";
  import { useAir } from "../../art/air.svelte";
  import Bolt from "../../art/Bolt.svelte";
  import { mix } from "../../art/colour";
  import { lookAt, lookStyle, useDay } from "../../art/day.svelte";
  import Falling from "../../art/Falling.svelte";
  import { plantHabits, type Plant } from "../../art/lake/plants";
  import { pauseOffScreen } from "../../art/pause";
  import Rings from "../../art/Rings.svelte";
  import { FAIR, under } from "../../art/weather";
  import type { SceneProps } from "../../look.svelte";
  import { bolsters } from "./clouds";
  import Fir from "./Fir.svelte";
  import { fir } from "./firs";
  import { HOURS, lightAt } from "./hours";
  import { range } from "./ridge";
  import Village from "./Village.svelte";

  // Christmas Eve in a mountain village: a train on the viaduct, skaters, the great tree. Every habit is a fir in the snow.
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const clear = $derived(lookAt(HOURS, shown));
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const LAND = ["m1", "m2", "cap", "f1", "h1", "h2", "h3", "h4"] as const;
  /** The words are always light, so fog lies in the valley and hardly pales the sky. */
  const look = $derived.by(() => {
    const colours = under(clear.colours, { ...now, fog: now.fog * 0.3 }, LAND, clear.night);
    colours.s1 = mix(colours.s1, "#26384f", now.cover * 0.3 * (1 - clear.night));
    return { ...clear, colours };
  });
  /** Dark clouds bring some of the evening: lamps, and the light round them. */
  const dusk = $derived(Math.max(clear.night, air.closed * 0.45, now.fog * 0.6));
  const light = $derived(lightAt(shown));
  const night = $derived(look.night);
  const plants = $derived(plantHabits(habits));
  const style = $derived(`${lookStyle(look)};--sx:${light.x.toFixed(1)}px;--sy:${light.y.toFixed(1)}px;--lean:${light.lean.toFixed(3)};--dusk:${dusk.toFixed(3)};--open:${air.open.toFixed(3)}`);

  const random = seeded(24);
  const whole = (value: number) => Math.round(value);
  /** Many dots in one path: every point is a line of no length with a round end. */
  const dots = (count: number, height: number, top = 0) => {
    const spots = Array.from({ length: count }, () => ({ x: whole(random() * 1440), y: whole(random() * height) }));
    return { path: spots.map(({ x, y }) => `M${x} ${y + top}h0`).join(""), spots };
  };
  const STARS = [1.6, 2.2, 3].map((size) => ({ size, path: dots(26, 220, 12).path }));
  /** The same flakes twice, one picture above the other, so that the fall has no end. */
  const FLAKES = [
    { size: 2.6, count: 46, seconds: 26, drift: 26 },
    { size: 4, count: 30, seconds: 18, drift: -34 },
    { size: 6, count: 15, seconds: 12, drift: 44 },
  ].map(({ count, ...flake }) => {
    const { spots } = dots(count, 510);
    return { ...flake, path: spots.map(({ x, y }) => `M${x} ${y}h0M${x} ${y - 510}h0`).join("") };
  });

  const FAR_RANGE = range([[-20, 300], [60, 270], [104, 288], [168, 248], [236, 284], [330, 256], [396, 290], [452, 276], [540, 236], [596, 262], [668, 206], [724, 246], [806, 168], [852, 206], [884, 190], [948, 236], [1046, 116], [1096, 172], [1128, 156], [1190, 214], [1296, 92], [1350, 150], [1384, 132], [1460, 190]], 350, 44);
  const NEAR_RANGE = range([[-20, 312], [90, 296], [210, 318], [392, 300], [520, 316], [640, 286], [700, 300], [790, 256], [866, 296], [1000, 240], [1100, 288], [1214, 226], [1320, 282], [1412, 236], [1460, 262]], 350, 30);

  const PIERS = Array.from({ length: 11 }, (_, i) => -30 + i * 60);
  const ARCHES = PIERS.map((x) => `M${x + 9} 384V336A21 21 0 0 1 ${x + 51} 336V384Z`).join("");

  /** A dark row of firs, in one path. */
  const forest = (from: number, to: number, base: (x: number) => number, height: number, step: number) => {
    let path = "";
    for (let x = from; x < to; x += step * (0.7 + random() * 0.6)) {
      const tall = height * (0.65 + random() * 0.6);
      const y = base(x);
      path += `M${whole(x)} ${whole(y - tall)}l${whole(tall * 0.2)} ${whole(tall * 0.5)}h-3l${whole(tall * 0.12)} ${whole(tall * 0.62)}h${-2 * whole(tall * 0.32) + 6}l${whole(tall * 0.12)} ${-whole(tall * 0.62)}h-3Z`;
    }
    return path;
  };
  const FAR_WOOD = forest(-10, 1450, (x) => 338 + Math.sin(x / 90) * 6, 20, 15);
  const NEAR_WOOD = forest(596, 720, (x) => 350 - (x - 596) * 0.05, 34, 17) + forest(1296, 1450, (x) => 356 - (x - 1296) * 0.06, 42, 19);

  const TALL_FIR = fir(5, 40, 150);
  const FRAME = [
    { x: 1398, y: 452, scale: 1.62 },
    { x: 1334, y: 436, scale: 0.92 },
    { x: 22, y: 432, scale: 0.98 },
    { x: 74, y: 420, scale: 0.6 },
  ];
  const SKATERS = [
    { x: 300, y: 402, scale: 0.86, coat: "#c33a40", scarf: "#f2c766", seconds: 17, delay: 0 },
    { x: 430, y: 412, scale: 1, coat: "#2f7a5c", scarf: "#fff0d8", seconds: 21, delay: -7 },
    { x: 380, y: 396, scale: 0.74, coat: "#e2a945", scarf: "#c33a40", seconds: 14, delay: -4 },
  ];
  const CARRIAGES = [0, 1, 2];
  /** Clouds like feather beds, the lowest row in front. */
  const LIDS = [
    { path: bolsters(5, 104, 50, 420), y: 104, thick: 50, seconds: 104, tone: 30 },
    { path: bolsters(16, 64, 46, 360), y: 64, thick: 46, seconds: 77, tone: 20 },
    { path: bolsters(28, 22, 44, 320), y: 22, thick: 44, seconds: 91, tone: 8 },
  ];
  const MIST = [
    { path: bolsters(3, 300, 26, 520), thick: 26, seconds: 88 },
    { path: bolsters(9, 344, 30, 460), thick: 30, seconds: 67 },
  ];
  /** The ice is wet, and there are puddles in the snow. */
  const RINGS = [[262, 400, 0.8], [336, 408], [404, 394, 0.8], [470, 404], [520, 396, 0.7]] as const;
</script>

{#snippet frameFir(x: number, y: number, scale: number)}
  <g transform="translate({x} {y}) scale({scale})">
    <path class="cast" d={TALL_FIR.body} fill="var(--shade)" />
    <path d="M-6 3V-14H6V3Z" fill="#4c3730" />
    <path d={TALL_FIR.body} fill="var(--f2)" />
    <path d={TALL_FIR.shade} fill="#021a1a" opacity=".28" />
    <path d={TALL_FIR.snow} fill="var(--h1)" />
    <ellipse cy="3" rx="26" ry="5.500" fill="var(--h2)" />
  </g>
{/snippet}

{#snippet skater(coat: string, scarf: string)}
  <path d="M-3 -9L-9 -2M2 -9L5 -1" stroke="#2a3440" stroke-width="2.8" stroke-linecap="round" />
  <path d="M-12 -.6H-6M2 .6H9" stroke="#dfe8ee" stroke-width="1.4" stroke-linecap="round" />
  <path d="M-6 -8Q-4 -22 2 -22Q7 -20 6 -8Z" fill={coat} />
  <path d="M1 -18L10 -14M0 -17L-9 -15" stroke={coat} stroke-width="3" stroke-linecap="round" />
  <circle cx="3" cy="-26" r="4.2" fill="#f1c9a5" />
  <path d="M-1.500 -26.500Q0 -32.500 5 -31Q8 -29.500 7 -27Z" fill={scarf} />
  <path d="M-1 -21.500H6M-1 -21.500L-9 -23" stroke={scarf} stroke-width="2.6" stroke-linecap="round" />
{/snippet}

{#snippet habitFir({ habit, x, y, scale, isOpen, growth, delay }: Plant)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-40" y="-125" width="80" height="132" fill="transparent" />
      <Fir type={habit.flower} color={habit.c} {growth} {delay} lit={isOpen} />
    </g>
  </g>
{/snippet}

{#snippet mist(i: number)}
  {@const { path, thick, seconds } = MIST[i]!}
  {#if now.fog > 0.05}<path class="cloudbed" d={path} stroke="color-mix(in srgb, var(--s3), var(--cap) 60%)" stroke-width={thick} stroke-linecap="round" opacity={now.fog * 0.5} style:animation-duration="{seconds}s" pointer-events="none" />{/if}
{/snippet}

<div class="lake" {style}>
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-sky" x2="0" y2="1">
        <stop stop-color="var(--s1)" />
        <stop offset=".42" stop-color="var(--s2)" />
        <stop offset=".6" stop-color="var(--s3)" />
      </linearGradient>
      <radialGradient id="{id}-sun">
        <stop stop-color="#fff0cf" stop-opacity=".85" />
        <stop offset=".4" stop-color="#ffe2b4" stop-opacity=".3" />
        <stop offset="1" stop-color="#ffe2b4" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-warm">
        <stop stop-color="#ffce7a" stop-opacity=".75" />
        <stop offset="1" stop-color="#ffb65c" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="{id}-bank" x2="0" y2="1">
        <stop stop-color="var(--h2)" />
        <stop offset="1" stop-color="var(--h4)" />
      </linearGradient>
      <linearGradient id="{id}-front" x2="0" y2="1">
        <stop stop-color="var(--h3)" />
        <stop offset="1" stop-color="var(--h4)" />
      </linearGradient>
      <linearGradient id="{id}-ice" x2="1" y2="1">
        <stop stop-color="var(--ice)" />
        <stop offset=".5" stop-color="var(--h1)" />
        <stop offset="1" stop-color="var(--ice)" />
      </linearGradient>
    </defs>

    <!-- Sky -->
    <rect width="1440" height="510" fill="url(#{id}-sky)" />
    {#if night > 0.4}
      <g opacity={Math.min(1, (night - 0.4) * 1.8) * air.open} stroke="#fff6e0" stroke-linecap="round">
        {#each STARS as { size, path }, i (size)}<path class="tw" d={path} stroke-width={size} style:animation-delay="{-i * 1.7}s" />{/each}
      </g>
    {/if}
    <g class="sunpos" opacity={air.open}>
      <circle r="190" fill="url(#{id}-sun)" opacity={light.isDay ? 1 : 0.55} />
      {#if light.isDay}
        <circle r="30" fill="#fff3d2" />
      {:else}
        <circle r="46" fill="#fdf1d3" />
        <path d="M-20 -14a9 9 0 1 0 .1 0ZM12 10a12 12 0 1 0 .1 0ZM16 -24a5 5 0 1 0 .1 0ZM-12 22a5 5 0 1 0 .1 0Z" fill="#e6d3ab" opacity=".6" />
        {#if shown > 21}
          <!-- Late at night somebody is on the way. -->
          <g opacity={Math.min(1, shown - 21)}>
            <g class="sleigh">
              <path d="M-66 9q8 -7 16 -5l22 -7M-66 9l-2 -5" fill="none" stroke="#f2c766" stroke-width="1" />
              <g fill="#0b1d25" stroke="#0b1d25" stroke-linecap="round" stroke-linejoin="round">
                {#each [0, 25] as x (x)}
                  <g transform="translate({x} {-x * 0.18})">
                    <path d="M-12 -4Q-4 -8 4 -6L9 -13L14 -12L12 -8L8 -3Q6 1 -2 1Q-11 1 -12 -4Z" stroke="none" />
                    <path d="M-10 -1L-15 6M-7 0L-6 8M3 0L9 6M5 -1L13 2M10 -13L8 -19M9.500 -16L5 -18M11 -13L14 -19M12.500 -16L17 -18" fill="none" stroke-width="1.5" />
                  </g>
                {/each}
                <path d="M-46 -4Q-44 6 -34 6H-22Q-16 6 -16 0Q-22 -1 -26 -3Q-30 -6 -34 -5Q-40 -4 -40 -9H-46Z" stroke-width="1" />
                <path d="M-48 11H-18Q-12 11 -12 6M-40 6V11M-24 6V11M-14 0L-10 -3L30 -9" fill="none" stroke-width="1.3" />
                <path d="M-37 -5Q-36 -14 -30 -14Q-25 -13 -25 -4Z" stroke="none" />
                <circle cx="-30" cy="-17" r="3.6" stroke="none" />
              </g>
              <path d="M-33.500 -18Q-31 -24 -26 -20L-25 -17" fill="#c33a40" />
            </g>
          </g>
        {/if}
      {/if}
    </g>

    {#if air.closed > 0}
      <g opacity={air.closed} transform="translate(0 {(air.closed - 1) * 90})" stroke-linecap="round">
        {#each LIDS as { path, y, thick, seconds, tone } (seconds)}
          {@const fill = `color-mix(in srgb, var(--s1), var(--m1) ${tone}%)`}
          <g class="cloudbed" style:animation-duration="{seconds}s"><rect x="-240" y="-90" width="1900" height={y + 84} {fill} /><path d={path} stroke={fill} stroke-width={thick} /></g>
        {/each}
      </g>
    {/if}
    <Bolt d="M756 124L730 172L747 176L718 234L766 167L748 163L772 124Z" thunder={now.thunder} />

    <!-- Mountains -->
    {#each [FAR_RANGE, NEAR_RANGE] as { rock, snow, dim }, i (i)}
      <path d={rock} fill="var(--m{i + 1})" />
      <path d={dim} fill="color-mix(in srgb, var(--cap), var(--m{i + 1}) 48%)" />
      <path d={snow} fill="var(--cap)" />
    {/each}
    <path d={FAR_WOOD} fill="var(--f1)" />

    <!-- The valley and the viaduct -->
    <path d="M-20 340Q160 326 340 338T700 330T1460 326V430H-20Z" fill="var(--h1)" />
    <path d="M-20 362Q140 344 300 356T640 366V430H-20Z" fill="var(--h2)" />
    <g class="train">
      <g transform="translate(0 301)">
        <g transform="translate(97 -17)" fill="var(--cap)">
          {#each [0, 1, 2] as i (i)}<circle class="steam" r="6" style:animation-delay="{-i * 0.8}s" />{/each}
        </g>
        {#each CARRIAGES as i (i)}
          <g transform="translate({-i * 50 + 28} 0)">
            <rect y="-17" width="46" height="15" rx="2.500" fill="color-mix(in srgb, #b8343a, #4a1f33 calc(var(--n) * 55%))" />
            <path d="M1 -17.500H45" stroke="var(--h1)" stroke-width="3" stroke-linecap="round" />
            <path d="M6 -10.500h6M16 -10.500h6M26 -10.500h6M36 -10.500h5" stroke="#ffe09a" stroke-width="6" />
            <path d="M9 0h0M17 0h0M31 0h0M38 0h0" stroke="#17262f" stroke-width="5" stroke-linecap="round" />
          </g>
        {/each}
        <path d="M78 -2V-20H90V-14H103Q108 -13 108 -7V-2Z" fill="#1f3a40" />
        <path d="M94 -14V-19H100V-14Z" fill="#1f3a40" />
        <path d="M77 -20.500H91" stroke="var(--h1)" stroke-width="3" stroke-linecap="round" />
        <rect x="81" y="-17" width="6" height="6" fill="#ffe09a" />
        <path d="M83 0h0M92 0h0M102 0h0" stroke="#c33a40" stroke-width="5.500" stroke-linecap="round" />
        <circle cx="108" cy="-9" r="2.600" fill="#fff3c9" />
        <circle cx="112" cy="-9" r="20" fill="url(#{id}-warm)" class="headlight" />
      </g>
    </g>
    <path fill-rule="evenodd" d="M-30 304H640V384H-30Z{ARCHES}" fill="color-mix(in srgb, #8d95a6, var(--m2) calc(30% + var(--n) * 45%))" />
    <path d={PIERS.map((x) => `M${x} 330V384`).join("")} stroke="#10202e" stroke-width="5" opacity=".14" />
    <path d="M-30 309H640" stroke="#10202e" stroke-width="2.500" opacity=".2" />
    <path d="M-30 304H640" stroke="var(--h1)" stroke-width="4.500" />

    {@render mist(0)}
    <!-- The hill of the village; the train goes into it -->
    <path d="M560 440Q572 330 628 318Q690 316 760 336T1010 344T1460 330V460H560Z" fill="var(--h2)" />
    <path d="M572 384Q580 338 604 326" fill="none" stroke="var(--shade)" stroke-width="7" stroke-linecap="round" opacity=".28" />
    <path d={NEAR_WOOD} fill="var(--f2)" />
    <ellipse cx="960" cy="386" rx="430" ry="58" fill="url(#{id}-warm)" class="village-glow" />
    <Village hour={shown} glow="{id}-warm" dim={air.closed} />

    <!-- The pond -->
    <path d="M196 402Q214 378 340 377T548 388T560 412T400 426T226 420Q194 414 196 402Z" fill="var(--h4)" />
    <path d="M206 403Q226 383 342 382T540 392T548 410T400 421T232 415Q204 410 206 403Z" fill="url(#{id}-ice)" />
    <path d="M262 400q50 -12 104 -2t96 -4M300 411q60 6 120 -4M420 392q40 -4 76 6" fill="none" stroke="#fff" stroke-width="1.300" stroke-linecap="round" opacity=".6" />
    <Rings at={RINGS} rain={now.rain} />
    <!-- Nobody skates in the rain. -->
    <g class="skaters" opacity={now.rain > 0.05 ? 0 : 1}>{#each SKATERS as { x, y, scale, coat, scarf, seconds, delay } (x)}
      <g transform="translate({x} {y})">
        <g class="skater" style:animation-duration="{seconds}s" style:animation-delay="{delay}s">
          <g transform="scale({scale})">{@render skater(coat, scarf)}</g>
        </g>
      </g>
    {/each}</g>
    {@render mist(1)}

    <!-- The snow where the habits grow -->
    <path d="M-10 424Q180 408 420 430T860 424T1180 420T1450 402V520H-10Z" fill="url(#{id}-bank)" />
    {#each FRAME as { x, y, scale } (x)}{@render frameFir(x, y, scale)}{/each}
    <g transform="translate(716 432)">
      <ellipse cx="4" cy="2" rx="24" ry="5" fill="var(--shade)" opacity=".5" />
      <path d="M0 -25A14 14 0 1 1 0 3A14 14 0 1 1 0 -25ZM0 -41.500A10.500 10.500 0 1 1 0 -20.500A10.500 10.500 0 1 1 0 -41.500ZM0 -55A8 8 0 1 1 0 -39A8 8 0 1 1 0 -55Z" fill="color-mix(in srgb, #fff, var(--h3) 55%)" />
      <path d="M8 -20A14 14 0 0 1 4 2A18 18 0 0 0 8 -20ZM8 -38A10.500 10.500 0 0 1 6 -23A14 14 0 0 0 8 -38Z" fill="var(--shade)" opacity=".5" />
      <path d="M-9 -34L-23 -42M-19 -40L-22 -47M10 -33L22 -44" stroke="#5b4136" stroke-width="2" stroke-linecap="round" />
      <path d="M-8 -41Q0 -36 8 -41L8 -37Q0 -32 -8 -37ZM3 -37L9 -24L4 -23L0 -36Z" fill="#c33a40" />
      <path d="M-7.500 -54H7.500M-5 -55V-64H5V-55Z" fill="#22343b" stroke="#22343b" stroke-width="2.600" stroke-linejoin="round" stroke-linecap="round" />
      <path d="M-5 -57H5" stroke="#c33a40" stroke-width="2.600" />
      <path d="M-3 -49h0M3 -49h0M0 -33h0M0 -28h0" stroke="#22343b" stroke-width="2.200" stroke-linecap="round" />
      <path d="M0 -47L10 -45L0 -44Z" fill="#e8893b" />
    </g>
    {#each plants as plant (plant.habit.id)}{#if plant.isBack}{@render habitFir(plant)}{/if}{/each}

    <path d="M-10 470Q200 444 480 462T960 470T1450 450V520H-10Z" fill="url(#{id}-front)" />
    <path d="M60 484q70 -12 150 -4M520 480q90 -8 190 4M1010 486q80 -12 170 -6M300 502q60 -8 130 -2M820 502q70 -8 150 0M1250 498q60 -10 120 -6" fill="none" stroke="var(--shade)" stroke-width="2.400" stroke-linecap="round" opacity=".35" />
    {#each plants as plant (plant.habit.id)}{#if !plant.isBack}{@render habitFir(plant)}{/if}{/each}

    <!-- Snow in the air; it gives way to rain -->
    {#if now.rain < 0.3}<g stroke="#fff" stroke-linecap="round" pointer-events="none" opacity={0.85 * (1 - now.rain * 3.3)}>
      {#each FLAKES as { size, seconds, drift, path } (size)}
        <path class="snowfall" d={path} stroke-width={size} style:animation-duration="{seconds}s" style:--drift="{drift}px" />
      {/each}
    </g>{/if}
  </svg>
  <Falling weather={now} {night} rain="#e6eef6" />
  {@render children?.(shown)}
</div>

<style>
  .cast {
    transform: matrix(1, 0, var(--lean), -0.24, 0, 0);
    opacity: calc((0.6 - var(--n) * 0.34) * var(--open));
  }
  .village-glow {
    opacity: calc(var(--dusk) * 0.62);
  }
  .headlight {
    opacity: var(--dusk);
  }
  .skaters {
    transition: opacity 1.4s;
  }
  .cloudbed {
    animation: pp-drift 90s ease-in-out infinite alternate;
  }
  .train {
    animation: travel 38s linear infinite;
  }
  .steam {
    opacity: 0;
    animation: steam 2.4s ease-out infinite;
  }
  .skater {
    animation: skate 18s ease-in-out infinite;
  }
  .snowfall {
    animation: fall 20s linear infinite;
  }
  .sleigh {
    animation: fly 20s linear infinite;
  }
  :global([data-resting]) :is(.train, .steam, .skater, .snowfall, .sleigh) {
    animation-play-state: paused;
  }
  @keyframes travel {
    0% {
      transform: translateX(-150px);
    }
    72%,
    100% {
      transform: translateX(760px);
    }
  }
  @keyframes steam {
    0% {
      transform: scale(0.4);
      opacity: 0.8;
    }
    100% {
      transform: translate(-46px, -26px) scale(1.7);
      opacity: 0;
    }
  }
  @keyframes skate {
    0% {
      transform: translate(-60px, 2px) scaleX(1);
    }
    44% {
      transform: translate(96px, -5px) scaleX(1);
    }
    50% {
      transform: translate(98px, 0) scaleX(-1);
    }
    94% {
      transform: translate(-58px, 6px) scaleX(-1);
    }
    100% {
      transform: translate(-60px, 2px) scaleX(1);
    }
  }
  @keyframes fall {
    from {
      transform: translate(0, 0);
    }
    50% {
      transform: translate(var(--drift), 255px);
    }
    to {
      transform: translate(0, 510px);
    }
  }
  @keyframes fly {
    0% {
      transform: translate(-210px, 40px) rotate(-7deg);
      opacity: 0;
    }
    24% {
      opacity: 1;
    }
    50% {
      transform: translate(0, 0) rotate(-4deg);
    }
    80% {
      opacity: 1;
    }
    100% {
      transform: translate(230px, -38px) rotate(-9deg);
      opacity: 0;
    }
  }
</style>
