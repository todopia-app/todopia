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
  import Bats from "./Bats.svelte";
  import Cat from "./Cat.svelte";
  import { shreds } from "./clouds";
  import Ghost from "./Ghost.svelte";
  import { HOURS, lightAt } from "./hours";
  import { limb } from "../limb";
  import Manor from "./Manor.svelte";
  import Pumpkin from "./Pumpkin.svelte";
  import Spider from "./Spider.svelte";

  // A crooked manor before a huge moon. The cat walks the graveyard's wall, bats hunt over the roofs, a spider hangs in the
  // dead tree, and once in a while somebody comes out who should not be there. Every habit is a pumpkin.
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const clear = $derived(lookAt(HOURS, shown));
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const LAND = ["m1", "m2", "h1", "h2", "h3", "h4", "path"] as const;
  /** Clouds leave it its purple, snow too at night, and fog the dark sky that its light words need. */
  const look = $derived.by(() => {
    const colours = under(clear.colours, { ...now, cover: now.cover * 0.5, fog: now.fog * 0.3 }, LAND, clear.night);
    for (const part of LAND) colours[part] = mix(colours[part], "#33264f", now.snow * clear.night * 0.55);
    return { ...clear, colours };
  });
  const light = $derived(lightAt(shown));
  const night = $derived(look.night);
  const plants = $derived(plantHabits(habits));
  const style = $derived(`${lookStyle(look)};--sx:${light.x.toFixed(1)}px;--sy:${light.y.toFixed(1)}px;--eye:#e2f26a;--hw-snow:${now.snow.toFixed(3)}`);

  const random = seeded(31);
  const whole = (value: number) => Math.round(value);
  /** Many stars in one path: every point is a line of no length with a round end. */
  const STARS = [1.5, 2.1, 2.9].map((size) => ({ size, path: Array.from({ length: 24 }, () => `M${whole(random() * 1440)} ${whole(10 + random() * 230)}h0`).join("") }));

  /** Torn bands of cloud; the two lower ones draw over the moon. */
  const CLOUDS = [
    { x: 860, y: 66, scale: 1, seconds: 118, opacity: 0.75 },
    { x: 1096, y: 214, scale: 0.86, seconds: 94, opacity: 0.85 },
    { x: 1300, y: 112, scale: 1.15, seconds: 134, opacity: 0.7 },
  ];
  /** The iron fence follows the ground from post to post. */
  const fence = (from: number, to: number, ground: (x: number) => number) => {
    let path = "";
    for (let x = from; x <= to; x += 12) {
      const y = whole(ground(x));
      path += `M${x} ${y}V${y - 25}m-2.500 3l2.500 -6l2.500 6`;
    }
    return `${path}M${from - 4} ${whole(ground(from)) - 17}Q${(from + to) / 2} ${whole(2 * ground((from + to) / 2) - (ground(from) + ground(to)) / 2) - 17} ${to + 4} ${whole(ground(to)) - 17}`;
  };
  const FENCES = fence(1050, 1206, (x) => 352 + (x - 1050) * 0.17) + fence(690, 786, (x) => 380 - (x - 690) * 0.3);
  /** The dead tree on the right, from its foot at 0,0. */
  const TREE = [
    limb([-2, 16, 62], [-6, -6, 40], [-12, -44, 29], [-4, -86, 25], [-9, -126, 22], [2, -168, 16], [-1, -208, 10], [10, -246, 6.5], [4, -278, 3.5], [12, -304, 0.8]),
    limb([-6, -114, 17], [-30, -146, 12], [-62, -164, 9], [-92, -160, 7], [-114, -170, 4.5], [-134, -164, 2.4], [-146, -170, 0.6]),
    limb([2, -122, 16], [28, -156, 12], [54, -176, 9], [82, -198, 7], [108, -204, 5]),
    limb([-58, -164, 7], [-76, -190, 5], [-72, -218, 3.6], [-86, -246, 2.4], [-84, -268, 0.6]),
    limb([52, -174, 7], [54, -202, 5], [70, -228, 3.4], [66, -254, 2], [74, -272, 0.6]),
    limb([5, -236, 5], [-14, -256, 3.4], [-18, -276, 2], [-28, -290, 0.6]),
    limb([-104, -166, 3.6], [-116, -186, 2.2], [-112, -202, 0.5]),
    limb([-76, -196, 3], [-96, -206, 2], [-106, -222, 0.5]),
    limb([8, -250, 3], [28, -268, 2], [32, -288, 0.5]),
    limb([82, -198, 4], [84, -222, 2.6], [96, -238, 0.6]),
    limb([-14, 4, 16], [-38, 8, 9], [-62, 16, 3]),
    limb([8, 4, 18], [34, 8, 10], [66, 16, 3]),
  ].join("");
  const LITTLE_TREE = [
    limb([0, 14, 30], [-3, -22, 17], [2, -60, 13], [-5, -96, 9], [3, -128, 5], [-3, -150, 0.6]),
    limb([0, -52, 9], [20, -78, 6.5], [44, -86, 4.5], [66, -104, 2.6], [72, -124, 0.5]),
    limb([-3, -78, 7], [-24, -98, 5], [-30, -122, 3], [-46, -138, 0.6]),
    limb([42, -86, 4], [58, -78, 2.6], [74, -82, 0.5]),
    limb([0, -110, 4], [16, -128, 2.6], [18, -146, 0.5]),
    limb([-26, -104, 3], [-42, -108, 2], [-56, -102, 0.5]),
  ].join("");
  const FAR_WOOD = [
    [66, 338, 0.34], [104, 334, 0.42], [150, 336, 0.3], [398, 334, 0.4], [436, 336, 0.3], [1226, 332, 0.4], [1264, 330, 0.3], [1306, 326, 0.44],
  ] as const;

  /** An orb web between the twig and the trunk: spokes to an uneven frame, and a thread that sags between them. */
  const web = (() => {
    const hub = [-41, -205] as const;
    const frame = [[-82, -256], [-44, -262], [-15, -258], [-4, -232], [-1, -200], [-9, -168], [-34, -152], [-62, -165], [-74, -186], [-73, -216]] as const;
    const corners = frame.flatMap((corner, i) => {
      const next = frame[(i + 1) % frame.length]!;
      return [corner, [(corner[0] + next[0]) / 2, (corner[1] + next[1]) / 2] as const];
    });
    const on = (i: number, share: number) => {
      const [x, y] = corners[i % corners.length]!;
      return [hub[0] + (x - hub[0]) * share, hub[1] + (y - hub[1]) * share] as const;
    };
    const point = ([x, y]: readonly [number, number]) => `${x.toFixed(1)} ${y.toFixed(1)}`;
    const spokes = corners.map((corner) => `M${hub.join(" ")}L${point(corner)}`).join("");
    const rings = [0.12, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]
      .map((share) => corners.map((_, i) => `${i ? "" : `M${point(on(0, share))}`}Q${point(on(i + 0.5 > corners.length ? 0 : i, share * 0.97))} ${point(on(i + 1, share))}`).join(""))
      .join("");
    return { spokes, rings, frame: `M${frame.map(point).join("L")}Z` };
  })();
  const TUFTS = Array.from({ length: 52 }, () => ({ x: whole(random() * 1440), y: whole(462 + random() * 46), scale: 0.7 + random() * 0.6 }))
    .map(({ x, y, scale }) => `M${x - 6 * scale} ${y}q${-1} ${-6 * scale} ${-4 * scale} ${-10 * scale}M${x} ${y}q0 ${-9 * scale} ${-2 * scale} ${-15 * scale}M${x + 5 * scale} ${y}q2 ${-7 * scale} ${6 * scale} ${-11 * scale}`)
    .join("");
  const LIDS = [
    { path: shreds(14, 66, 84), seconds: 63, wood: 14 },
    { path: shreds(3, 20, 66), seconds: 49, wood: 36 },
  ];
  /** Puddles on the footpath and between the pumpkins, and the drops in them. */
  const PUDDLES = [[868, 392, 1.5], [776, 462, 1.9], [318, 494, 2.6], [1130, 496, 2.4]] as const;
  const RINGS = PUDDLES.flatMap(([x, y, size]) => [[x - 9 * size, y, size * 0.42], [x + 8 * size, y + 0.6 * size, size * 0.34]] as const);
</script>

{#snippet cloud()}
  <path d="M-190 6Q-120 -2 -84 -8Q-60 -20 -30 -14Q-6 -26 26 -15Q62 -20 88 -8Q140 -6 196 2Q150 6 118 6Q96 12 60 9Q30 16 -4 10Q-50 15 -80 9Q-130 11 -190 6Z" />
  <path d="M-96 26Q-40 19 0 20Q50 15 112 24Q60 29 14 27Q-40 31 -96 26Z" opacity=".6" />
{/snippet}

{#snippet habitPumpkin({ habit, x, y, scale, isOpen, growth, delay }: Plant)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-44" y="-92" width="88" height="100" fill="transparent" />
      <Pumpkin type={habit.flower} color={habit.c} {growth} {delay} lit={isOpen} />
    </g>
  </g>
{/snippet}

<div class="lake" {style}>
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-sky" x2="0" y2="1">
        <stop stop-color="var(--s1)" />
        <stop offset=".43" stop-color="var(--s2)" />
        <stop offset=".72" stop-color="var(--s3)" />
      </linearGradient>
      <radialGradient id="{id}-haze">
        <stop stop-color="#f6d9a8" stop-opacity=".7" />
        <stop offset=".4" stop-color="#d99a78" stop-opacity=".32" />
        <stop offset="1" stop-color="#d99a78" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-candle">
        <stop stop-color="#ffb44a" stop-opacity=".7" />
        <stop offset="1" stop-color="#ff8a2b" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-stare">
        <stop stop-color="#e6ff6a" stop-opacity=".55" />
        <stop offset="1" stop-color="#e6ff6a" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="{id}-stone" x2="1">
        <stop stop-color="color-mix(in srgb, var(--stone), var(--wood) 46%)" />
        <stop offset="1" stop-color="var(--stone)" />
      </linearGradient>
      <linearGradient id="{id}-moon" x1=".2" x2=".8" y2="1">
        <stop stop-color="#f7f0d8" />
        <stop offset="1" stop-color="#e6bd7c" />
      </linearGradient>
      <linearGradient id="{id}-fog" x2="0" y2="1">
        <stop stop-color="var(--fog)" stop-opacity=".62" />
        <stop offset="1" stop-color="var(--fog)" stop-opacity="0" />
      </linearGradient>
      <linearGradient id="{id}-front" x2="0" y2="1">
        <stop stop-color="var(--h3)" />
        <stop offset="1" stop-color="var(--h4)" />
      </linearGradient>
    </defs>

    <!-- Sky -->
    <rect width="1440" height="510" fill="url(#{id}-sky)" />
    {#if night > 0.4}
      <g opacity={Math.min(1, (night - 0.4) * 1.7) * air.open} stroke="#fdf0d0" stroke-linecap="round">
        {#each STARS as { size, path }, i (size)}<path class="tw" d={path} stroke-width={size} style:animation-delay="{-i * 1.6}s" />{/each}
      </g>
    {/if}
    <g class="sunpos">
      <!-- Behind closed clouds only its glow is left. -->
      <circle r={light.isDay ? 180 : 210} fill="url(#{id}-haze)" opacity={(light.isDay ? 1 : 0.62) * (0.45 + air.open * 0.55)} />
      <g opacity={air.open}>
        {#if light.isDay}
          <circle r="34" fill="#ffe7c0" opacity=".8" />
        {:else}
          <circle r="102" fill="url(#{id}-moon)" />
          <path d="M-52 -34a22 20 0 1 0 .1 0ZM22 26a27 24 0 1 0 .1 0ZM44 -48a14 13 0 1 0 .1 0ZM-22 44a12 10 0 1 0 .1 0ZM-6 -72a9 8 0 1 0 .1 0ZM76 0a8 9 0 1 0 .1 0Z" fill="#b98f5e" opacity=".34" />
          <path d="M-62 14Q-34 -12 -8 6Q-2 26 -26 34Q-54 34 -62 14ZM6 -44Q34 -58 62 -34Q66 -10 44 -8Q14 -14 6 -44Z" fill="#a98a72" opacity=".2" />
        {/if}
      </g>
    </g>
    {#each CLOUDS as { x, y, scale, seconds, opacity } (x)}
      <g transform="translate({x} {y}) scale({scale})">
        <g class="cloud" fill="var(--cl)" {opacity} style:animation-duration="{seconds}s">{@render cloud()}</g>
      </g>
    {/each}

    {#if air.closed > 0}
      <g opacity={air.closed} transform="translate(0 {(air.closed - 1) * 90})">
        {#each LIDS as { path, seconds, wood } (seconds)}<path class="cloud" d={path} style:animation-duration="{seconds}s" style:fill="color-mix(in srgb, color-mix(in srgb, var(--s1), var(--cl) 45%), var(--wood) {wood}%)" />{/each}
      </g>
    {/if}
    <Bolt d="M1100 92L1078 138L1091 142L1062 186L1075 190L1036 262L1086 184L1072 180L1106 136L1092 132L1112 92ZM1076 190L1096 214L1090 216L1112 244L1084 218L1090 215L1070 196Z" thunder={now.thunder} colour="#f4ecff" />

    <!-- Far hills with a crooked wood -->
    <path d="M-20 330Q90 286 210 304T430 292T640 312T860 288T1100 300T1300 270T1460 290V420H-20Z" fill="var(--m1)" />
    <path d="M-20 352Q120 322 270 334T560 330T820 340T1120 332T1460 318V430H-20Z" fill="var(--m2)" />
    <g fill="var(--m2)">
      {#each FAR_WOOD as [x, y, scale] (x)}<path transform="translate({x} {y}) scale({scale})" d={LITTLE_TREE} />{/each}
    </g>

    <!-- The low hill with the graves -->
    <path d="M-20 388Q120 352 300 362T620 374T820 420V470H-20Z" fill="var(--h1)" />
    {#if now.snow > 0}<path class="hw-snow" d="M163 410L162 371Q160 361 169 358Q172 347 179 347Q187 345 191 355Q199 357 199 366V400ZM248 400L249 372L236 371L237 362L250 363L251 343L261 344L259 364L272 365L271 374L258 373L256 400ZM312 402L310 366L320 369L325 358L334 363L343 352L348 400Z" />{/if}
    <g fill="url(#{id}-stone)">
      <g transform="translate(182 398) rotate(-8)">
        <path d="M-18 6V-34Q-19 -44 -10 -46Q-6 -56 1 -55Q9 -56 12 -46Q19 -43 18 -34V6Z" />
        <path d="M-2 -46V-26M-8 -40H5" stroke="var(--wood)" stroke-width="2.600" opacity=".6" fill="none" />
        <path d="M18 -20L10 -16L12 -8L4 -2" stroke="var(--wood)" stroke-width="1.300" opacity=".6" fill="none" />
      </g>
      <g transform="translate(252 394) rotate(4)">
        <path d="M-5 8L-4 -26H-17V-35H-4L-5 -54H5L4 -35H17V-26H4L5 8Z" />
      </g>
      <g transform="translate(330 398) rotate(-3)">
        <path d="M-17 6L-18 -30L-9 -26L-3 -37L6 -31L16 -42L17 6Z" />
        <path d="M-9 -17H9M-9 -10H5" stroke="var(--wood)" stroke-width="1.800" opacity=".5" fill="none" />
        <path d="M22 6L25 -4L40 -1L38 8Z" />
      </g>
    </g>
    <path d="M148 406Q160 394 176 400Q190 392 206 402Q222 398 234 402Q246 392 262 399Q284 396 300 403Q312 393 330 400Q352 392 376 406V420H148Z" fill="var(--h2)" />

    <!-- The manor on its hill -->
    <path d="M500 440Q700 402 782 350Q850 312 930 316T1090 356T1300 392T1460 380V460H500Z" fill="var(--h1)" />
    <path d="M1090 356Q1200 376 1300 392T1460 380V460H980Q1120 420 1090 356Z" fill="var(--h2)" opacity=".7" />
    <Ghost {night} />
    <path d={FENCES} fill="none" stroke="var(--wood)" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round" />
    <Manor hour={shown} glow="{id}-candle" dim={air.closed} />
    <path d="M894 336Q892 348 926 356T900 388Q800 408 774 432T742 480H838Q838 452 880 432T980 390Q1008 366 948 350Q920 344 922 336Z" fill="var(--path)" />
    <path d="M912 342q8 6 22 9M940 366q-6 10 -26 16M880 404q-34 8 -52 22M806 440q-14 12 -18 26" fill="none" stroke="var(--h1)" stroke-width="3" stroke-linecap="round" stroke-dasharray="7 9" opacity=".5" />

    <!-- The graveyard's wall and whose way it is -->
    <g transform="translate(434 352)">
      {#if now.snow > 0}<path class="hw-snow" d="M-2 8L0 -1L20 -4Q60 -6 98 -4H176Q210 -7 236 -4L252 1L253 14H-1Z" />{/if}
      <path d="M4 60L2 16L-3 13L-1 5L20 2L22 0H98L100 1H176L178 0H236L250 3L252 11L240 14L246 24L258 30L264 60Z" fill="url(#{id}-stone)" />
      <path d="M2 14H242M6 27H246M6 40H258M36 1V14M74 1V14M118 1V14M160 1V14M204 1V14M22 14V27M58 14V27M98 14V27M140 14V27M182 14V27M222 14V27M40 27V40M82 27V40M124 27V40M166 27V40M206 27V40" stroke="var(--wood)" stroke-width="1.500" opacity=".42" fill="none" />
      <path d="M0 4.500L20 2L22 .5H98L100 1.500H176L178 .5H236L249 3" fill="none" stroke="var(--rim)" stroke-width="1.400" opacity=".5" />
      <path d="M58 1Q62 -3 70 1Q74 14 66 18Q62 10 56 12ZM186 1Q196 -3 206 1Q204 20 198 10Q192 24 190 8Z" fill="var(--h3)" />
    </g>
    <Cat glow="{id}-stare" />

    <g class="hw-bats" opacity={air.isWet ? 0 : 1}><Bats /></g>

    <!-- Fog between the hills -->
    <path class="fog" fill="url(#{id}-fog)" d="M-160 404Q-60 372 60 388T300 380T540 394T760 380T1010 396T1230 384T1600 394V446H-160Z" />
    <path class="fog other" fill="url(#{id}-fog)" opacity=".8" d="M-160 428Q40 400 220 414T600 406T900 420T1200 402T1600 416V466H-160Z" />

    {#if now.fog > 0.05}
      <!-- More of it, as high as the manor's door -->
      <g opacity={now.fog}>
        {#each [-112, -62, -20] as rise, i (rise)}<g transform="translate(0 {rise})"><path class={["fog", { other: i % 2 }]} fill="url(#{id}-fog)" d="M-160 404Q-60 372 60 388T300 380T540 394T760 380T1010 396T1230 384T1600 394V470H-160Z" /></g>{/each}
      </g>
    {/if}

    <!-- The mossy ground where the pumpkins grow -->
    <path d="M-10 428Q200 404 440 430T900 440T1200 426T1450 404V520H-10Z" fill="var(--h2)" />
    <g transform="translate(1352 440)">
      <g fill="none" stroke="var(--rim)" stroke-width=".7">
        <path d={web.spokes + web.frame} opacity=".5" />
        <path d={web.rings} opacity=".62" />
      </g>
      <g transform="translate(-117 -168)"><Spider /></g>
      {#if now.snow > 0}<path class="hw-snow" d={TREE} transform="translate(0 -4)" />{/if}
      <path d={TREE} fill="var(--rim)" opacity=".42" transform="translate(-1.600 -1)" />
      <path d={TREE} fill="var(--wood)" />
      <path d="M-15 -52Q-20 -72 -8 -82Q4 -76 3 -58Q-2 -44 -15 -52Z" fill="#020104" />
      <path class="hw-eyes" d="M-10 -64l3.500 1.500M-.5 -62.500l-3 .8" stroke="#ffb53d" stroke-width="2.200" stroke-linecap="round" />
    </g>
    {#if now.snow > 0}<path class="hw-snow" d={LITTLE_TREE} transform="translate(34 436.500)" />{/if}
    <path transform="translate(34 440)" d={LITTLE_TREE} fill="var(--wood)" />
    {#each plants as plant (plant.habit.id)}{#if plant.isBack}{@render habitPumpkin(plant)}{/if}{/each}

    <path d="M-10 466Q220 450 520 461T1060 468T1450 456V520H-10Z" fill="url(#{id}-front)" />
    <path d={TUFTS} fill="none" stroke="color-mix(in srgb, #b9d86a, var(--h3) calc(30% + var(--n) * 38%))" stroke-width="1.900" stroke-linecap="round" opacity=".55" />
    {#if now.rain > 0.05}
      <g opacity={now.rain * 0.8} fill="color-mix(in srgb, var(--s3), var(--wood) 30%)">{#each PUDDLES as [x, y, size] (x)}<ellipse cx={x} cy={y} rx={22 * size} ry={3.4 * size} />{/each}</g>
      <Rings at={RINGS} rain={now.rain} colour={look.colours.rim} />
    {/if}
    {#each plants as plant (plant.habit.id)}{#if !plant.isBack}{@render habitPumpkin(plant)}{/if}{/each}
  </svg>
  <Falling weather={now} {night} rain="#d9cfe8" snow="#f3effa" />
  {@render children?.(shown)}
</div>

<style>
  /* What lies on a thing is its own shape a little higher, drawn behind it. */
  .hw-snow {
    fill: color-mix(in srgb, #fff, var(--h1) calc(8% + var(--n) * 50%));
    opacity: var(--hw-snow);
  }
  .hw-bats {
    transition: opacity 1.4s;
  }
  .hw-eyes {
    transform-box: fill-box;
    transform-origin: center;
    animation: hw-eyes 19s linear infinite;
  }
  .fog {
    animation: creep 34s ease-in-out infinite alternate;
  }
  .other {
    animation-duration: 47s;
    animation-direction: alternate-reverse;
  }
  :global([data-resting]) :is(.hw-eyes, .fog) {
    animation-play-state: paused;
  }
  /* Whoever lives in the hollow opens its eyes only for a while. */
  @keyframes hw-eyes {
    0%,
    38%,
    100% {
      transform: scaleY(0);
    }
    39%,
    62%,
    64%,
    93% {
      transform: none;
    }
    63%,
    94% {
      transform: scaleY(0);
    }
  }
  @keyframes creep {
    from {
      transform: translateX(-90px);
    }
    to {
      transform: translateX(90px);
    }
  }
</style>
