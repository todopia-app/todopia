<script module lang="ts">
  import Mini from "./Mini.svelte";

  export { Mini };
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { seeded } from "../../../../life/domain/misc";
  import { lidPath, useAir } from "../../art/air.svelte";
  import Bolt from "../../art/Bolt.svelte";
  import { mix } from "../../art/colour";
  import { lookAt, lookStyle, useDay } from "../../art/day.svelte";
  import Falling from "../../art/Falling.svelte";
  import { plantHabits, type Plant } from "../../art/lake/plants";
  import { pauseOffScreen } from "../../art/pause";
  import Rings from "../../art/Rings.svelte";
  import { FAIR, under } from "../../art/weather";
  import type { SceneProps } from "../../look.svelte";
  import { EDGE, glints, LOWER, MIDDLE, UPPER, WALL, type Terrace } from "./coast";
  import { HORIZON, LOOKS, sunAt } from "./hours";
  import OldOlive from "./OldOlive.svelte";
  import Sprig from "./Sprig.svelte";
  import Temple from "./Temple.svelte";

  // A grove high over the sea: the oldest tree of it, terraces down to a cape, a temple against the light. The habits are
  // small olives of every kind on the terrace; their fruit ripens when they are done.
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const LAND = ["isle", "isle2", "capeL", "cape", "far", "mid", "near", "nearD", "grass", "stoneL", "stone", "barkL", "leaf", "light", "silver"] as const;
  const look = $derived.by(() => {
    const clear = lookAt(LOOKS, shown);
    // The light words need a deep sky: what fog there is lies lower, over the sea.
    const colours = under(clear.colours, { ...now, fog: now.fog * 0.4 }, LAND, clear.night);
    colours.s1 = mix(colours.s1, "#27333c", now.cover * 0.42 * (1 - clear.night));
    for (const part of ["isle", "isle2"] as const) colours[part] = mix(colours[part], colours.s2, now.cover * 0.5 * (1 - now.snow));
    // The temple is lit at night and white under any sky; the wood stays warm.
    for (const part of ["marble", "marbleD", "bark", "barkD", "mass", "shade"] as const) colours[part] = mix(colours[part], clear.colours[part], 0.7);
    // Snow on the leaves does not turn over in the wind.
    colours.silver = mix(colours.silver, colours.light, now.snow);
    return { ...clear, colours };
  });
  const sun = $derived(sunAt(shown));
  const plants = $derived(plantHabits(habits));
  const night = $derived(look.night);
  const between = (from: number, to: number) => Math.min(1, Math.max(0, (shown - from) / (to - from)));
  const dusk = $derived(between(18.6, 20.4));
  const mist = $derived(Math.max(1 - between(6.5, 9.5), now.fog));
  /** The boats stay in the harbour when it pours. */
  const calm = $derived(Math.max(0, 1 - now.rain * 1.3));

  const random = seeded(17);
  const tenth = (value: number) => Math.round(value * 10) / 10;
  const stars = Array.from({ length: 60 }, () => ({ x: tenth(random() * 1440), y: tenth(6 + random() * 240), r: tenth(0.6 + random() * 1), delay: tenth(random() * 5) })).filter(({ x, y }) => x > 620 || y > 214 || y < 20);
  /** The Milky Way stands on the temple and leans to the left; most stars are close to its middle. */
  const DUST = Array.from({ length: 230 }, () => {
    const way = random();
    const off = (random() + random() + random() - 1.5) * (64 + way * 46);
    const r = 0.35 + random() ** 3 * 1.1;
    return `M${tenth(812 - way * 128 + off - r)} ${tenth(256 - way * 270)}a${tenth(r)} ${tenth(r)} 0 1 1 ${tenth(2 * r)} 0a${tenth(r)} ${tenth(r)} 0 1 1 ${tenth(-2 * r)} 0Z`;
  }).join("");
  const ROAD = [glints(26, 3, 58), glints(26, 9, 66), glints(22, 14, 50)];
  /** Banks of cloud over the sea. They part on the left of the temple, where one shaft of light falls. */
  const BANKS = [
    { d: lidPath({ seed: 14, y: 168, widest: 420 }), seconds: 97, share: 46 },
    { d: lidPath({ seed: 27, y: 118, widest: 360 }), seconds: 79, share: 26 },
    { d: lidPath({ seed: 8, y: 66, widest: 300 }), seconds: 113, share: 10 }
  ];
  const PUDDLES = "M168 497Q196 488 244 491T330 497Q300 505 240 504T168 497ZM588 500Q618 492 668 494T742 500Q704 508 650 507T588 500ZM884 496Q920 488 958 490T1016 496Q986 503 940 502T884 496Z";
  const RINGS = [[214, 497, 0.9], [284, 499, 0.7], [640, 500, 0.8], [704, 501, 0.7], [936, 496, 0.8], [60, 316, 0.5], [196, 340, 0.8], [330, 322, 0.6], [452, 352, 0.9], [560, 318, 0.5], [640, 376, 0.9], [110, 384, 1]] as const;
  const LAMPS = [
    { x: 96, y: 292, size: 0.8 },
    { x: 418, y: 284, size: 0.7 },
    { x: 560, y: 312, size: 1 },
    { x: 250, y: 330, size: 1.2 }
  ];
  /** Dry grass, in groups. */
  const TUFTS = [18, 122, 250, 328, 470, 548, 655, 760, 884, 962, 1064, 1100, 1206, 1296, 1392, 1424]
    .flatMap((x, i) => Array.from({ length: 2 + (i % 3) }, (_, k) => [x + k * 9 + random() * 6, (i % 2 ? 492 : 458) + random() * 9] as const))
    .map(([x, y]) => Array.from({ length: 5 }, (_, blade) => { const lean = (blade - 2) * 2.4 + random() * 3; return `M${tenth(x + blade * 1.2)} ${tenth(y)}q${tenth(lean * 0.2)} ${tenth(-7 - random() * 5)} ${tenth(lean)} ${tenth(-11 - random() * 9)}`; }).join(""))
    .join("");
  /** By day as it is, darker at night. */
  const dim = (of: string) => `color-mix(in srgb, ${of}, #141a14 calc(var(--n) * 56%))`;
</script>

{#snippet plant({ habit, x, scale, isOpen, growth, delay }: Plant, y: number)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-34" y="-110" width="68" height="118" fill="transparent" />
      <Sprig type={habit.flower} color={habit.c} share={Math.min(1, habit.val / habit.goal)} {isOpen} {growth} {delay} />
    </g>
  </g>
{/snippet}

{#snippet trees({ wood, mass, light, silver, ground }: Terrace["trees"], tone: string)}
  <path d={ground} fill="var(--barkD)" opacity=".22" />
  <path d={wood} fill="var(--bark)" />
  <path d={mass} fill="color-mix(in srgb, var(--mass), {tone})" />
  <path d={light} fill="color-mix(in srgb, var(--leaf), {tone})" />
  <path d={silver} fill="color-mix(in srgb, var(--silver), {tone})" />
{/snippet}

{#snippet stones({ stones: some, pale, dark }: Terrace["stones"])}
  <path d={some} fill="var(--stone)" />
  <path d={pale} fill="var(--stoneL)" />
  <path d={dark} fill="color-mix(in srgb, var(--stone), var(--stoneD))" />
{/snippet}

<div class="lake" style={lookStyle(look)}>
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-sky" x2="0" y2="1"><stop offset=".39" stop-color="var(--s1)" /><stop offset=".8" stop-color="var(--s2)" /><stop offset="1" stop-color="var(--s3)" /></linearGradient>
      <linearGradient id="{id}-sea" x2="0" y2="1"><stop stop-color="var(--sea1)" /><stop offset=".22" stop-color="color-mix(in srgb, var(--sea1), var(--sea2) 62%)" /><stop offset=".8" stop-color="var(--sea2)" /></linearGradient>
      <radialGradient id="{id}-glow"><stop stop-color="var(--sun)" stop-opacity=".9" /><stop offset=".24" stop-color="var(--sun)" stop-opacity=".42" /><stop offset=".6" stop-color="var(--sun)" stop-opacity=".12" /><stop offset="1" stop-color="var(--sun)" stop-opacity="0" /></radialGradient>
      <radialGradient id="{id}-warm"><stop stop-color="#ffcf86" stop-opacity=".75" /><stop offset=".4" stop-color="#ffb866" stop-opacity=".26" /><stop offset="1" stop-color="#ffb866" stop-opacity="0" /></radialGradient>
      <radialGradient id="{id}-shaft"><stop stop-color="var(--sun)" stop-opacity=".62" /><stop offset=".45" stop-color="var(--sun)" stop-opacity=".26" /><stop offset="1" stop-color="var(--sun)" stop-opacity="0" /></radialGradient>
      <linearGradient id="{id}-haze" x2="0" y2="1"><stop stop-color="var(--s3)" stop-opacity="0" /><stop offset=".6" stop-color="var(--s3)" stop-opacity=".6" /><stop offset="1" stop-color="var(--s3)" stop-opacity="0" /></linearGradient>
      <radialGradient id="{id}-milk"><stop stop-color="#dfe3dc" stop-opacity=".42" /><stop offset=".5" stop-color="#b9c8cc" stop-opacity=".17" /><stop offset="1" stop-color="#b9c8cc" stop-opacity="0" /></radialGradient>
      <linearGradient id="{id}-ground" x2="0" y2="1"><stop stop-color="var(--mid)" /><stop offset="1" stop-color="var(--near)" /></linearGradient>
      <linearGradient id="{id}-front" x2="0" y2="1"><stop stop-color="var(--near)" /><stop offset="1" stop-color="var(--nearD)" /></linearGradient>
      <linearGradient id="{id}-slope" x2="0" y2="1"><stop stop-color="var(--far)" /><stop offset="1" stop-color="var(--mid)" /></linearGradient>
      <linearGradient id="{id}-hush" x2="0" y2="1"><stop offset=".84" stop-color="var(--s1)" stop-opacity=".96" /><stop offset="1" stop-color="var(--s1)" stop-opacity="0" /></linearGradient>
      <radialGradient id="{id}-mist"><stop stop-color="var(--s3)" stop-opacity=".78" /><stop offset=".55" stop-color="var(--s3)" stop-opacity=".4" /><stop offset="1" stop-color="var(--s3)" stop-opacity="0" /></radialGradient>
      <radialGradient id="{id}-shadow"><stop stop-color="var(--barkD)" stop-opacity=".62" /><stop offset=".6" stop-color="var(--barkD)" stop-opacity=".34" /><stop offset="1" stop-color="var(--barkD)" stop-opacity="0" /></radialGradient>
    </defs>

    <!-- Sky -->
    <rect width="1440" height={HORIZON + 2} fill="url(#{id}-sky)" />
    {#if night > 0.45}
      <g opacity={(night - 0.45) * 1.8 * air.open}>
        <g transform="rotate(-26 806 262)" fill="url(#{id}-milk)"><ellipse cx="806" cy="110" rx="96" ry="250" /><ellipse cx="812" cy="170" rx="44" ry="190" /><ellipse cx="794" cy="60" rx="36" ry="150" /></g>
        <path d={DUST} fill="#f4ecd8" opacity=".85" />
        {#each stars as { x, y, r, delay }, i (i)}<circle class="tw" cx={x} cy={y} {r} fill="#fff6dc" style:animation-delay="{-delay}s" />{/each}
      </g>
    {/if}
    <rect class="ol-hush" width="1440" height="236" fill="url(#{id}-hush)" opacity={1 - night * 0.7} />
    {#if shown < 21}
      <g class="ol-sun" opacity={air.open} style:--x="{sun.x.toFixed(1)}px" style:--y="{sun.y.toFixed(1)}px"><circle class="ol-glow" r="200" fill="url(#{id}-glow)" /><circle r="25" fill="color-mix(in srgb, var(--sun), #fffdf2 40%)" /></g>
    {/if}
    <g fill="var(--cloud)" opacity={(0.5 - night * 0.3) * (1 - air.closed)}>
      <path class="cloud" style:animation-duration="83s" d="M560 226Q640 214 720 218T860 210Q800 224 730 226T560 226Z" />
      <path class="cloud" style:animation-duration="67s" d="M300 236Q360 228 430 231T540 226Q490 238 430 238T300 236Z" />
      <path class="cloud" style:animation-duration="71s" d="M640 170Q700 160 760 163T840 158Q800 170 750 171T640 170Z" opacity=".7" />
    </g>

    {#if air.closed > 0}
      <g opacity={air.closed} transform="translate(0 {(air.closed - 1) * 70})">
        {#each BANKS as { d, seconds, share } (seconds)}<path class="cloud" {d} fill="color-mix(in srgb, var(--s1), var(--s2) {share}%)" style:animation-duration="{seconds}s" />{/each}
      </g>
    {/if}
    <Bolt thunder={now.thunder} d="M470 168L438 214H458L430 262L486 204H464L492 168Z" />

    <!-- Islands in the haze and the sea -->
    <path d="M-10 266V246C40 236 76 222 120 226S196 246 250 250S330 262 372 266Z" fill="var(--isle)" />
    <path d="M330 266C370 254 400 236 446 234S520 250 560 254S600 262 624 266Z" fill="color-mix(in srgb, var(--isle), var(--s3) 38%)" />
    <path d="M120 266C160 258 190 246 226 248S300 262 330 266Z" fill="var(--isle2)" />
    <rect y={HORIZON} width="1440" height="200" fill="url(#{id}-sea)" />
    <rect y="226" width="1440" height="66" fill="url(#{id}-haze)" />
    <g transform="translate({Math.min(sun.x, 690).toFixed(1)} 0)" fill="var(--glint)" opacity={(1 - night * 0.85) * (0.25 + air.open * 0.75)}>
      {#each ROAD as d, i (i)}<path class="ol-glint" style:animation-delay="{i * -1.9}s" {d} />{/each}
    </g>
    {#if air.closed > 0 && night < 0.5}
      <g fill="url(#{id}-shaft)" opacity={air.closed * (1 - night * 2) * (1 - now.rain * 0.6) * (1 - now.fog * 0.8)}><ellipse transform="translate(600 250) skewX(-17)" rx="46" ry="136" /><ellipse transform="translate(648 256) skewX(-13)" rx="24" ry="120" /><ellipse cx="566" cy="352" rx="120" ry="17" /></g>
    {/if}
    <g fill="var(--glint)" opacity=".28">
      <path class="flow" d="M40 306q60 -3 120 0q-60 3 -120 0ZM300 296q44 -2 88 0q-44 2 -88 0ZM470 330q50 -3 100 0q-50 3 -100 0ZM150 344q70 -4 140 0q-70 4 -140 0Z" />
      <path class="flow" style:animation-delay="-3s" d="M200 318q50 -3 100 0q-50 3 -100 0ZM430 306q30 -2 60 0q-30 2 -60 0ZM20 366q70 -4 140 0q-70 4 -140 0ZM380 358q60 -4 120 0q-60 4 -120 0Z" />
    </g>
    {#if dusk > 0}
      <g opacity={dusk * calm}>
        {#each LAMPS as { x, y, size }, i (x)}
          <g transform="translate({x} {y}) scale({size})"><g class="rowb" style:animation-delay="{i * -1.3}s">
            <circle r="20" cx="0" cy="-7" fill="url(#{id}-warm)" />
            <path d="M-2 4L-1 34L1 34L2 4Z" fill="#ffd79a" opacity=".45" />
            <path d="M-13 -1H12L15 -4L10 4H-9Z" fill="#141a20" /><path d="M-1 -1V-8" stroke="#141a20" stroke-width="1.4" /><circle cy="-8" r="2.4" fill="#fff0c4" />
          </g></g>
        {/each}
      </g>
    {/if}
    <g class="ol-sail" opacity={(1 - dusk) * calm} style:--sail="color-mix(in srgb, var(--marble), var(--s1) calc(var(--n) * 62%))"><g transform="translate(330 300)">
      <path d="M-13 1H14L10 6H-9Z" fill="var(--stoneD)" /><path d="M-1 -1V-36C10 -26 14 -14 14 -2Z" fill="var(--sail)" /><path d="M-3 -2V-31C-9 -22 -13 -12 -14 -3Z" fill="var(--sail)" opacity=".78" /><path d="M-9 8H10L4 24H-2Z" fill="var(--sail)" opacity=".22" />
    </g></g>

    {#if now.fog > 0.02}<rect y="160" width="1440" height="250" fill="url(#{id}-haze)" opacity={now.fog} /><rect y="206" width="1440" height="110" fill="url(#{id}-haze)" opacity={now.fog * 0.8} />{/if}
    <!-- An eagle, far away -->
    <g opacity={air.isWet ? 0 : Math.max(0, 1 - night * 1.4)}><g class="ol-wide"><g class="ol-high"><path class="ol-bank" d="M0 -3C-5 -5 -11 -8 -19 -7.500L-26 -4L-21.500 -4.500L-26 -1.500L-20.500 -2.500L-22.500 .5C-15 -.5 -8 1.500 -3 3L-4.500 9H4.500L3 3C8 1.500 15 -.5 22.500 .5L20.500 -2.500L26 -1.500L21.500 -4.500L26 -4L19 -7.500C11 -8 5 -5 0 -3Z" fill="color-mix(in srgb, var(--barkD), var(--s2) 22%)" /></g></g></g>

    <!-- The cape and the temple on it -->
    <path d="M1450 196C1340 196 1240 210 1160 226S1000 262 930 270L800 272L772 275L758 284L750 300L738 306L734 326L722 340L716 366L704 380L700 430H1450Z" fill="var(--cape)" />
    <path d="M800 272L772 275L758 284L750 300L738 306L734 326L722 340L716 366L704 380L700 430H752L744 388L758 356L750 328L772 306L776 286Z" fill="var(--capeL)" />
    <path d="M800 272L776 286L772 306L750 328L758 356L744 388L752 430H800L786 380L800 344L788 318L806 292Z" fill="var(--capeD)" opacity=".55" />
    <path d="M758 284L766 290L758 302L750 300ZM734 326L744 326L740 340L722 344ZM716 366L728 364L722 384L704 384Z" fill="#fff" opacity=".16" />
    <path d="M1450 196C1340 196 1240 210 1160 226S1000 262 930 270L800 272C860 280 930 284 1000 274S1130 240 1220 232S1380 222 1450 224Z" fill="var(--capeL)" opacity=".55" />
    <path class="flow" d="M664 398Q690 390 706 396Q684 402 664 398ZM678 410Q696 403 716 408Q700 414 678 410Z" fill="#fff" opacity=".5" />
    <g transform="translate(866 273) scale(1.18)">
      <circle cy="-16" r="84" fill="url(#{id}-warm)" opacity={Math.max(dusk, now.rain * 0.45)} />
      <Temple />
      {#if now.snow > 0}<path d="M-52 -43.500Q-44 -47 -16 -46.400T20 -43.500ZM-58 0V-2.400L-50 -4.800H56L63 -2.400V0Z" fill="color-mix(in srgb, #fff, #8d9cb0 calc(var(--n) * 80%))" opacity={now.snow} />{/if}
    </g>

    <!-- The hillside comes down in terraces -->
    <path d="M1450 250C1330 246 1210 256 1110 272S960 298 900 308S800 336 780 366S750 420 740 440H1450Z" fill="url(#{id}-slope)" />
    {@render stones(UPPER.stones)}
    {@render trees(UPPER.trees, "var(--far) 34%")}
    <path d="M1450 312C1330 306 1190 316 1090 326S940 344 880 356S780 384 750 408S720 440 700 450H1450Z" fill="url(#{id}-slope)" />
    {@render stones(MIDDLE.stones)}
    {@render trees(MIDDLE.trees, "var(--mid) 16%")}
    <!-- A goat on the edge of the terrace: it grazes, and lifts its head -->
    <g transform="translate(936 353) scale(.84)" fill={dim("#6b5240")}>
      <ellipse cx="6" cy="0" rx="26" ry="3" fill="var(--barkD)" opacity=".3" />
      <path d="M-9 -16L-7 -1H-10L-13 -16ZM16 -17L20 -9L18 -1H15L16.500 -8L11 -15Z" fill={dim("#43332a")} />
      <path d="M23 -31C26 -36 30 -37 31 -35C30 -32 28 -29 24 -27Z" />
      <path d="M-18 -29C-12 -33 2 -31 13 -33C21 -34 26 -29 25 -21L22 -14L25 -8L22.500 0H19.500L20.500 -7.500L15 -14C6 -11 -5 -10 -10 -12L-13 0H-16L-17 -14C-21 -18 -22 -26 -18 -29Z" />
      <path d="M-18 -29C-12 -33 2 -31 13 -33C18 -33.500 21 -32 23 -29.500C12 -30 0 -27 -14 -27ZM-20 -24L-15 -14L-14.500 0H-16L-17 -14Z" fill={dim("#c9a883")} />
      <g class="ol-graze">
        <path d="M-7 -31C-12 -35 -16 -42 -18 -47L-27 -43C-26 -34 -22 -24 -16 -17Z" /><path d="M-27 -43C-26 -34 -22 -24 -16 -17L-15 -20C-20 -28 -23 -36 -23.500 -44Z" fill={dim("#c9a883")} />
        <path d="M-24 -50C-23 -57 -17 -62 -9 -61C-5 -60 -2 -57 -1 -53C-5 -57 -9 -58 -13 -56C-17 -54 -18 -51 -19 -48Z" fill={dim("#8d7a62")} />
        <path d="M-17 -49C-22 -53 -29 -48 -37 -40C-39 -37 -38 -34.500 -35 -34.500C-29 -35 -24 -38 -19 -40Z" /><path d="M-34 -35L-34 -27L-29 -36Z" fill={dim("#43332a")} /><path d="M-19 -47C-14 -49 -10 -47 -8 -44C-12 -43 -16 -43 -19 -45Z" fill={dim("#43332a")} />
        <circle cx="-26" cy="-45" r="1.200" fill="#17110c" />
      </g>
    </g>
    <path d="M-10 402C120 396 220 410 330 416S560 424 660 418S820 396 920 388S1200 368 1450 366V470H-10Z" fill="url(#{id}-slope)" />
    {@render trees(LOWER, "var(--mid) 8%")}
    {#if mist > 0}
      <g opacity={mist} fill="url(#{id}-mist)"><g class="cloud"><ellipse cx="180" cy="408" rx="330" ry="34" /><ellipse cx="930" cy="372" rx="300" ry="30" /></g><g class="cloud" style:animation-duration="77s"><ellipse cx="600" cy="418" rx="280" ry="26" /><ellipse cx="1060" cy="326" rx="240" ry="20" /></g></g>
    {/if}

    <!-- The terrace of the habits -->
    <path d={EDGE} fill="url(#{id}-ground)" class="ol-top" />
    <rect y="454" width="1440" height="58" fill="var(--stoneD)" />
    {@render stones(WALL)}
    <path d="M-10 478Q360 472 720 478T1450 476V512H-10Z" fill="url(#{id}-front)" />
    {#if now.rain > 0.02}<path d={PUDDLES} fill="color-mix(in srgb, var(--s2), var(--s3) 40%)" opacity={Math.min(0.8, now.rain)} />{/if}
    <Rings at={RINGS} rain={now.rain} />
    <ellipse cx="1290" cy="496" rx="300" ry="20" fill="url(#{id}-shadow)" />
    <ellipse cx="1330" cy="450" rx="230" ry="16" fill="url(#{id}-shadow)" />
    <OldOlive through="color-mix(in srgb, color-mix(in srgb, var(--s3), var(--far) 40%), var(--barkD) calc(var(--n) * 55%))" />
    <rect class="ol-hush" width="1440" height="236" fill="url(#{id}-hush)" opacity=".74" />
    <path d={TUFTS} fill="none" stroke="var(--grass)" stroke-width="1.3" stroke-linecap="round" opacity=".85" />
    {#each plants as one (one.habit.id)}{#if one.isBack}{@render plant(one, 455)}{/if}{/each}
    {#each plants as one (one.habit.id)}{#if !one.isBack}{@render plant(one, 501)}{/if}{/each}
  </svg>
  <Falling weather={now} {night} rain="#dfe6e4" />
  {@render children?.(shown)}
</div>

<style>
  .ol-sun {
    transform: translate(var(--x), var(--y));
  }
  .ol-hush {
    display: none;
  }
  /* A phone's greeting reaches across the picture: behind it the sky is even, and the sun stays below. */
  @media (max-width: 767px) {
    .ol-hush {
      display: block;
    }
    .ol-sun {
      transform: translate(var(--x), max(var(--y), 226px));
    }
    .ol-glow {
      transform: scale(0.55);
    }
  }
  .ol-glint {
    animation: ol-glint 3.7s ease-in-out infinite alternate;
  }
  .ol-wide {
    animation: ol-wide 17s ease-in-out infinite alternate;
  }
  .ol-high {
    animation: ol-high 17s ease-in-out -8.5s infinite alternate;
  }
  .ol-bank {
    animation: ol-bank 17s ease-in-out infinite alternate;
  }
  .ol-graze {
    transform-origin: -12px -25px;
    animation: ol-graze 19s ease-in-out infinite;
  }
  @keyframes ol-wide {
    from {
      transform: translateX(560px);
    }
    to {
      transform: translateX(752px);
    }
  }
  @keyframes ol-high {
    from {
      transform: translateY(166px);
    }
    to {
      transform: translateY(206px);
    }
  }
  @keyframes ol-bank {
    0% {
      transform: rotate(14deg) scale(0.72, 0.6);
    }
    50% {
      transform: rotate(0deg) scale(0.8);
    }
    100% {
      transform: rotate(-14deg) scale(0.72, 0.6);
    }
  }
  @keyframes ol-graze {
    0%,
    100% {
      transform: rotate(-78deg);
    }
    8%,
    22% {
      transform: rotate(-70deg);
    }
    15%,
    30% {
      transform: rotate(-79deg);
    }
    38%,
    72% {
      transform: none;
    }
    44%,
    60% {
      transform: rotate(-5deg);
    }
    84% {
      transform: rotate(-74deg);
    }
  }
  .ol-sail {
    animation: ol-sail 240s linear -60s infinite;
  }
  @keyframes ol-glint {
    from {
      opacity: 0.25;
      transform: translateX(-4px);
    }
    to {
      opacity: 0.95;
      transform: translateX(4px);
    }
  }
  @keyframes ol-sail {
    from {
      transform: translateX(-420px);
    }
    to {
      transform: translateX(380px);
    }
  }
  :global([data-resting]) :is(.ol-glint, .ol-sail, .ol-wide, .ol-high, .ol-bank, .ol-graze) {
    animation-play-state: paused;
  }
  @media (prefers-reduced-motion: reduce) {
    .ol-glint,
    .ol-sail,
    .ol-high,
    .ol-bank,
    .ol-graze {
      animation: none;
    }
    .ol-wide {
      animation: none;
      transform: translate(660px, 180px) scale(0.8);
    }
  }
</style>
