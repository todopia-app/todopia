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
  import Cabin from "./Cabin.svelte";
  import { HOURS, lightAt } from "./day";
  import Lantern from "./Lantern.svelte";
  import Owl from "./Owl.svelte";
  import { bank, forest, pine } from "./pines";

  /** A cabin by a pine lake, after sunset. Habits are paper lanterns along the shore, and the water doubles their light. */
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const look = $derived(lookAt(HOURS, day.shown));
  const light = $derived(lightAt(day.shown));
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const seen = $derived.by(() => {
    const { c1, c2, f3 } = look.colours;
    // The cabin and the nearest pines keep their colours: what is near is not grey.
    // The light words need a deep sky: the fog itself lies on the lake.
    return { ...look, colours: { ...under(look.colours, { ...now, fog: now.fog * 0.6 }, ["m1", "m2", "f1", "k1", "k2"], look.night), c1, c2, f3 } };
  });
  const snow = $derived(mix("#eef3f1", "#8494a0", look.night));
  /** Under a closed sky the cabin has its lights on by day too. */
  const lamps = $derived(Math.max(look.night, air.closed * (0.5 + now.rain * 0.4)));
  /** Rain puts the fire out, and who sat by it is in the cabin. */
  const fire = $derived(Math.max(0, 1 - now.rain * 3));

  /** The strip of shore between the lake and the water in front. */
  const shoreAt = (x: number) => 442 + Math.sin(x / 190) * 5;
  const LANTERN = 0.86;
  const plants = $derived(plantHabits(habits).map((plant) => ({ ...plant, y: shoreAt(plant.x) + (plant.isBack ? -8 : 10), scale: plant.scale * LANTERN })));

  const random = seeded(5);
  const scatter = (count: number, one: () => string) => Array.from({ length: count }, one).join("");
  const near = (value: number) => Math.round(value * 10) / 10;
  const STAR_DUST = scatter(130, () => `M${near(random() * 1440)} ${near(random() ** 1.2 * 260)}h0`);
  const STARS = Array.from({ length: 12 }, () => ({ x: near(random() * 1440), y: near(12 + random() * 200), r: near(1.2 + random()), delay: near(random() * 5) }));
  const GRASS = scatter(120, () => {
    const x = near(random() * 1440);
    const tall = near(5 + random() * 9);
    return `M${x} ${near(shoreAt(x) + 2 - random() * 12)}q${near(random() * 4 - 2)} ${-tall / 2} ${near(random() * 8 - 4)} ${-tall}`;
  });

  const FAR_WOODS = forest(3, -20, 1470, 17, 40, (x) => 318 - Math.sin(x / 210) * 5);
  const LEFT_WOODS = forest(8, -30, 330, 25, 84, (x) => 340 - Math.max(0, 250 - x) * 0.05);
  const RIGHT_WOODS = forest(14, 1010, 1470, 30, 128, (x) => 352 - (x - 1010) * 0.03);
  const CABIN_WOODS = [pine(846, 350, 122), pine(1010, 350, 168), pine(1046, 352, 138), pine(884, 348, 146), pine(972, 346, 128)].join("");

  const CLOUDS = [
    { x: 980, y: 92, scale: 1.1, seconds: 84 },
    { x: 1270, y: 150, scale: 0.9, seconds: 70 },
    { x: 640, y: 236, scale: 0.8, seconds: 96 },
    { x: 150, y: 262, scale: 0.9, seconds: 78 },
  ];
  /** The same flat clouds, so many and so wide that they are one lid; the nearest are the darkest. */
  const LID = [
    { x: 1130, y: 168, wide: 3.1, high: 1.5, seconds: 104, tone: 34 },
    { x: 420, y: 196, wide: 3.6, high: 1.3, seconds: 88, tone: 30 },
    { x: 800, y: 124, wide: 3.4, high: 1.8, seconds: 96, tone: 24 },
    { x: 150, y: 132, wide: 3.2, high: 2, seconds: 112, tone: 18 },
    { x: 1330, y: 104, wide: 3, high: 2.2, seconds: 82, tone: 16 },
    { x: 520, y: 62, wide: 4, high: 2.6, seconds: 118, tone: 10 },
    { x: 1080, y: 42, wide: 4, high: 2.6, seconds: 92, tone: 6 },
  ];
  const RINGS = [[70, 372], [214, 352, 0.8], [290, 408], [404, 366, 0.9], [498, 390], [620, 360, 0.8], [660, 420], [860, 424], [1010, 418, 0.9], [1196, 420], [1320, 414], [180, 486, 1.3], [452, 494, 1.3], [700, 484, 1.2], [946, 496, 1.3], [1250, 488, 1.2]] as const;
  const FOG = [[250, 318, 620, 40, 58], [1120, 326, 640, 46, 72], [680, 384, 760, 38, 64]] as const;
  const DUCKS = [
    { x: 300, y: 376, scale: 0.9 },
    { x: 336, y: 384, scale: 0.6 },
    { x: 356, y: 388, scale: 0.55 },
  ];
  const SPARKS = [
    { x: -6, seconds: 2.6 },
    { x: 2, seconds: 3.3 },
    { x: 7, seconds: 2.9 },
    { x: -2, seconds: 3.9 },
    { x: 4, seconds: 2.2 },
  ];
  const FIREFLIES = [
    { x: 110, y: 404 },
    { x: 452, y: 414 },
    { x: 640, y: 426 },
    { x: 1120, y: 392 },
    { x: 1230, y: 414 },
  ];
</script>

{#snippet lantern({ habit, x, y, scale, isOpen, growth, delay }: Plant)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-36" y="-130" width="72" height="136" fill="transparent" />
      <Lantern type={habit.flower} color={habit.c} lit={isOpen} share={Math.min(1, habit.val / habit.goal)} {growth} {delay} />
    </g>
  </g>
{/snippet}

<!-- Snow on the boughs: the same wood behind itself, a little higher. -->
{#snippet snowy(woods: string)}
  {#if now.snow > 0}<path d={woods} transform="translate(-.6 -2.6)" fill={snow} opacity={now.snow} />{/if}
{/snippet}

<div class="lake" style="{lookStyle(seen)};--sx:{light.x.toFixed(1)}px;--sy:{light.y.toFixed(1)}px">
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-sky" x2="0" y2="1">
        <stop stop-color="var(--s1)" />
        <stop offset=".4" stop-color="var(--s2)" />
        <stop offset=".64" stop-color="var(--s3)" />
      </linearGradient>
      <radialGradient id="{id}-halo">
        <stop stop-color="var(--sh)" stop-opacity=".5" />
        <stop offset=".4" stop-color="var(--sh)" stop-opacity=".14" />
        <stop offset="1" stop-color="var(--sh)" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="{id}-water" x2="0" y2="1">
        <stop stop-color="var(--w1)" />
        <stop offset=".7" stop-color="var(--w2)" />
      </linearGradient>
      <linearGradient id="{id}-front" x2="0" y2="1">
        <stop stop-color="var(--w2)" />
        <stop offset="1" stop-color="var(--f3)" />
      </linearGradient>
      <linearGradient id="{id}-bank" x2="0" y2="1">
        <stop stop-color="var(--k1)" />
        <stop offset="1" stop-color="var(--k2)" />
      </linearGradient>
      <linearGradient id="{id}-mist">
        <stop stop-color="var(--sh)" stop-opacity="0" />
        <stop offset=".5" stop-color="var(--sh)" stop-opacity=".5" />
        <stop offset="1" stop-color="var(--sh)" stop-opacity="0" />
      </linearGradient>
      <radialGradient id="{id}-fog">
        <stop stop-color="var(--sh)" stop-opacity=".62" />
        <stop offset=".5" stop-color="var(--sh)" stop-opacity=".36" />
        <stop offset="1" stop-color="var(--sh)" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-fire">
        <stop stop-color="#ffbd66" stop-opacity=".8" />
        <stop offset=".36" stop-color="#ff9a45" stop-opacity=".26" />
        <stop offset="1" stop-color="#ff9a45" stop-opacity="0" />
      </radialGradient>
      <!-- One light on the water for every colour of lantern. -->
      {#each plants.filter(({ isOpen }) => isOpen) as { habit } (habit.id)}
        <radialGradient id="{id}-glow-{habit.id}">
          <stop stop-color={habit.c} stop-opacity=".75" />
          <stop offset="1" stop-color={habit.c} stop-opacity="0" />
        </radialGradient>
      {/each}
    </defs>

    <!-- Sky -->
    <rect width="1440" height="510" fill="url(#{id}-sky)" />
    {#if look.night > 0.4}
      <g opacity={((look.night - 0.4) / 0.6) * air.open} fill="#fff">
        <path d={STAR_DUST} stroke="#e8efec" stroke-width="1.5" stroke-linecap="round" opacity=".6" />
        {#each STARS as { x, y, r, delay } (x)}<circle class="tw" cx={x} cy={y} {r} style:animation-delay="{-delay}s" />{/each}
      </g>
    {/if}
    <g class="sunpos" opacity={air.open ** 2}>
      <circle r="150" fill="url(#{id}-halo)" />
      {#if light.isSun}
        <circle r="25" fill="var(--sh)" opacity=".8" />
      {:else}
        <circle r="26" fill="#f3efdf" />
        <g fill="#cfcbb9" opacity=".7">
          <circle cx="-8" cy="-7" r="5.5" />
          <circle cx="8" cy="4" r="7" />
          <circle cx="-7" cy="11" r="3.6" />
          <circle cx="11" cy="-12" r="2.8" />
        </g>
      {/if}
    </g>
    {#each CLOUDS as { x, y, scale, seconds } (x)}
      <g transform="translate({x} {y}) scale({scale})" opacity={1 - air.closed}>
        <g class="cloud" fill="var(--m1)" style:animation-duration="{seconds}s">
          <path d="M-150 10Q-120 -10 -80 -4Q-50 -26 -8 -14Q30 -30 66 -6Q110 -12 150 10Q70 20 0 16T-150 10Z" opacity=".34" />
          <path d="M-90 22Q-30 8 40 14T140 24Q40 34 -90 22Z" opacity=".22" />
        </g>
      </g>
    {/each}

    {#if air.closed > 0}
      <g opacity={air.closed} transform="translate(0 {(air.closed - 1) * 60})">
        {#each LID as { x, y, wide, high, seconds, tone } (x)}
          <path class="cloud" fill="color-mix(in srgb, var(--s1), var(--s3) {tone}%)" style:animation-duration="{seconds}s" d={bank(x, y, wide, high)} />
        {/each}
      </g>
    {/if}
    <Bolt thunder={now.thunder} colour="#eef4e6" d="M1152 150L1128 196H1146L1116 262L1172 186H1152L1176 150Z" />

    <!-- Mountains, the far woods -->
    <path d="M-20 322L70 268L112 284L196 232L248 262L300 246L392 296L470 270L548 300L640 254L700 280L776 226L850 268L920 240L1010 288L1100 236L1160 262L1250 214L1330 262L1390 244L1470 280V330H-20Z" fill="var(--m1)" />
    <path d="M196 232L248 262L230 262L216 252L206 264L194 250L180 258L158 256ZM776 226L850 268L826 262L806 250L796 262L778 246L764 254L740 252ZM1250 214L1330 262L1304 254L1284 242L1272 254L1254 234L1238 246L1206 236Z" fill="var(--sh)" opacity=".16" />
    <path d="M-20 326L120 292L260 308L420 286L600 312L800 288L960 306L1120 284L1300 304L1470 282V330H-20Z" fill="var(--m2)" />
    <path d={FAR_WOODS} fill="var(--f1)" />
    <path d="M-20 314H1460V326H-20Z" fill="var(--f1)" />

    <!-- The lake -->
    <rect y="322" width="1440" height="190" fill="url(#{id}-water)" />
    <path d="M-20 322H1460Q1200 332 720 330T-20 334Z" fill="var(--f1)" opacity=".5" />
    <g class="path0" style:opacity={0.6 * air.open} stroke="var(--sh)" stroke-linecap="round" stroke-width="2.6">
      <path d="M-34 334h68M-22 344h50M-42 355h66M-16 366h52M-36 378h64M-22 391h44M-40 405h72M-14 419h36" />
    </g>
    <g class="flow" stroke="var(--sh)" stroke-linecap="round" stroke-width="1.7" opacity=".6">
      <path d="M96 366h54M212 398h70M410 352h48M470 384h60M392 414h52M1150 398h60M1272 410h70M560 344h40M1080 420h48M30 418h60" />
    </g>
    {@render snowy(LEFT_WOODS)}
    <path d={LEFT_WOODS} fill="var(--f2)" />
    <path d="M-20 326Q140 318 262 332T392 346Q240 356 -20 352Z" fill="var(--f2)" />
    {#each DUCKS as { x, y, scale }, i (x)}
      <g transform="translate({x} {y}) scale({scale})">
        <g class="swan" style:animation-delay="{-i * 0.6}s">
          <path d="M-26 6H30" stroke="var(--sh)" stroke-width="1.5" stroke-linecap="round" opacity=".4" />
          <path d="M-17 -2Q-22 -8 -14 -8Q-2 -13 8 -7Q10 -10 9 -14Q9 -20 15 -20Q20 -20 20 -15L26 -13L20 -11.5Q18 -4 12 1Q6 5 -8 4Q-15 3 -17 -2Z" fill="var(--f3)" />
          <path d="M9 -9Q12 -7 16 -9L15 -6Q12 -4.5 8.5 -6.5Z" fill="var(--sh)" opacity=".8" />
        </g>
      </g>
    {/each}

    <!-- The headland: woods, the cabin, the fire, the jetty -->
    {@render snowy(RIGHT_WOODS)}
    <path d={RIGHT_WOODS} fill="var(--f2)" />
    {@render snowy(CABIN_WOODS)}
    <path d={CABIN_WOODS} fill="var(--f3)" />
    <path d="M664 388Q712 366 776 362T960 350T1200 346T1460 338V404Q1240 410 1060 402T820 404T664 388Z" fill="url(#{id}-bank)" />
    <path d="M664 388Q730 398 820 400T1060 398T1460 398V406Q1240 412 1060 405T820 407T664 388Z" fill="var(--k2)" />
    <g transform="translate(936 354)" style:--n={lamps}><Cabin {snow} rain={now.rain} snowed={now.snow} /></g>
    <g class="windows-on-water flow" stroke="#ffc36e" stroke-linecap="round" stroke-width="3" style:--n={lamps}>
      <path d="M906 412h34M912 420h20M961 411h20M964 419h12M989 411h20M992 419h12M752 410h36M758 418h22M764 426h12" />
    </g>
    <!-- Jetty and canoe -->
    <g transform="translate(700 384)">
      <path d="M-8 2V16M-42 8V22M-78 14V28" stroke="var(--c2)" stroke-width="4.6" stroke-linecap="round" />
      <path d="M24 -8L-86 11L-84 17L28 -1Z" fill="var(--c1)" />
      <path d="M8 -5l3 6M-12 -2l3 6M-32 2l3 6M-52 5l3 6M-70 8l3 6" stroke="var(--c2)" stroke-width="1.5" />
    </g>
    <g transform="translate(552 408)">
      <g class="rowb">
        <path d="M-52 8H50" stroke="var(--sh)" stroke-width="1.5" stroke-linecap="round" opacity=".35" />
        <path d="M-56 -13Q-48 -5 -34 -5H34Q48 -5 56 -13Q54 7 32 8H-32Q-54 7 -56 -13Z" fill="#a3523d" />
        <path d="M-56 -13Q-48 -5 -34 -5H34Q48 -5 56 -13Q52 0 32 0H-32Q-52 0 -56 -13Z" fill="#c8745a" />
        <path d="M-18 -5V0M18 -5V0" stroke="#5e2f24" stroke-width="3" />
        <path d="M-30 -9L36 -16" stroke="#d9b88a" stroke-width="2.2" stroke-linecap="round" />
        <path d="M36 -19q10 -2 13 1q-2 5 -12 4.5Z" fill="#d9b88a" />
      </g>
    </g>
    <!-- The fire, and who sits by it -->
    <g transform="translate(772 374)">
      <path d="M-40 3H-22M24 3H44" stroke="var(--c2)" stroke-width="8" stroke-linecap="round" />
      <g opacity={fire}>
      <circle class="blaze" cy="-10" r="104" fill="url(#{id}-fire)" />
      <g transform="translate(-31 -1)">
        <path d="M-7 0Q-9 -15 0 -16Q8 -15 7 0Z" fill="#b65a44" />
        <path d="M-3 0H12V5" fill="none" stroke="#3a4650" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
        <path d="M3 -10L11 -8" stroke="#b65a44" stroke-width="4" stroke-linecap="round" />
        <rect x="11" y="-12" width="5" height="6" rx="1.3" fill="#efe6d6" />
        <circle cx="1" cy="-21" r="5.3" fill="#e8c3a2" />
        <path d="M-4.8 -21Q-5 -28 1.5 -27.5Q7 -27 6.5 -22Q1 -24 -4.8 -21Z" fill="#d9b04f" />
      </g>
      <!-- A dog, asleep -->
      <path d="M18 3Q18 -7 29 -6Q35 -10 40 -6L42 -8L43 -3Q45 0 41 3Z" fill="#8d7355" />
      </g>
      <path d="M-9 4L9 -1M9 4L-9 -1" stroke="var(--c2)" stroke-width="4" stroke-linecap="round" />
      {#if fire > 0}<g opacity={fire}>
      <g class="flames">
        <path class="flame" d="M-8 0Q-13 -12 -3 -18Q-4 -12 0 -13Q-1 -22 5 -28Q4 -19 9 -13Q12 -5 7 0Z" fill="#ff8f3f" />
        <path class="flame late" d="M-4 0Q-7 -7 -1 -11Q0 -8 2 -9Q2 -14 4 -16Q8 -6 4 0Z" fill="#ffd877" />
      </g>
      {#each SPARKS as { x, seconds }, i (x)}<circle class="spark-up" cx={x} cy="-20" r="1.5" fill="#ffc46a" style:animation-duration="{seconds}s" style:animation-delay="{-i * 0.9}s" />{/each}
      </g>{/if}
    </g>

    <!-- Mist over the water by day -->
    <g opacity={0.75 - look.night * 0.5}>
      <ellipse class="cloud" cx="420" cy="336" rx="420" ry="11" fill="url(#{id}-mist)" style:animation-duration="40s" />
      <ellipse class="cloud" cx="1180" cy="340" rx="330" ry="8" fill="url(#{id}-mist)" style:animation-duration="52s" />
    </g>

    {#if now.fog > 0.05}
      <g opacity={now.fog}>
        {#each FOG as [x, y, rx, ry, seconds] (x)}<ellipse class="cloud" cx={x} cy={y} {rx} {ry} fill="url(#{id}-fog)" style:animation-duration="{seconds}s" />{/each}
      </g>
    {/if}

    <!-- The water in front, the shore with the lanterns, their light on the water -->
    <rect y="446" width="1440" height="70" fill="url(#{id}-front)" />
    {#each plants as { habit, x, isOpen, scale } (habit.id)}
      <g transform="translate({x} 480) scale({scale} 1)" class={["double", { lit: isOpen }]}>
        {#if isOpen}<ellipse rx="54" ry="34" fill="url(#{id}-glow-{habit.id})" />{/if}
        <g class="flow" stroke={habit.c} stroke-linecap="round" stroke-width="3.4"><path d="M-17 -12h34M-22 -3h40M-14 6h32M-18 15h26M-7 24h18" /></g>
      </g>
    {/each}
    <Rings at={RINGS} rain={now.rain} colour="var(--sh)" />
    <path d="M-10 436Q240 424 470 438T940 436T1450 430V452Q1180 462 940 456T470 460T-10 458Z" fill="url(#{id}-bank)" />
    <path d="M-10 455Q240 462 470 458T940 454T1450 450V454Q1180 464 940 459T470 463T-10 460Z" fill="var(--sh)" opacity=".22" />
    <path d={GRASS} fill="none" stroke="var(--k1)" stroke-width="1.7" stroke-linecap="round" />
    {#each plants as plant (plant.habit.id)}{#if plant.isBack}{@render lantern(plant)}{/if}{/each}
    {#each plants as plant (plant.habit.id)}{#if !plant.isBack}{@render lantern(plant)}{/if}{/each}

    <!-- The old pine in front, with the owl -->
    <path d="M1412 520Q1424 380 1422 240T1430 -10H1450V520Z" fill="var(--c2)" />
    <path d="M1424 500Q1434 380 1432 240T1440 -10H1450V520Z" fill="#000" opacity=".28" />
    <path d="M1424 60v26M1426 130v34M1420 300v40M1418 372v30M1428 230v30" stroke="var(--c1)" stroke-width="2" stroke-linecap="round" opacity=".6" />
    <path d="M1428 194Q1376 184 1306 201Q1292 204 1290 209Q1354 206 1428 213Z" fill="var(--c2)" />
    <g fill="var(--f3)">
      <path d="M1450 -20Q1360 -22 1276 22Q1300 22 1312 18Q1290 32 1278 48Q1304 42 1324 30Q1312 46 1308 62Q1334 50 1350 34Q1346 52 1350 68Q1372 52 1382 34Q1384 54 1394 66Q1410 50 1450 40Z" />
      <path d="M1450 62Q1384 66 1328 104Q1344 104 1356 98Q1342 112 1336 126Q1358 118 1374 104Q1368 122 1370 136Q1390 122 1400 106Q1404 124 1414 134Q1430 118 1450 112Z" />
      <path d="M1450 262Q1392 270 1346 304Q1362 304 1374 298Q1360 312 1356 326Q1376 318 1392 304Q1388 320 1392 334Q1408 322 1416 306Q1424 320 1434 328L1450 316Z" />
      <path d="M1312 203Q1294 208 1280 222Q1294 222 1302 218Q1296 228 1296 236Q1308 230 1316 220Q1318 230 1324 236Q1332 224 1336 208Z" />
    </g>
    <g transform="translate(1352 190)"><Owl /></g>

    {#if look.night > 0.3}
      <g opacity={air.isWet ? 0 : look.night}>
        {#each FIREFLIES as { x, y }, i (x)}<circle class="ff" cx={x} cy={y} r="2.6" fill="#ffe88e" style:animation-delay="{-i * 1.4}s" />{/each}
      </g>
    {/if}
  </svg>
  <Falling weather={now} night={look.night} rain="#c3d3d1" snow="#bccbcb" />
  {@render children?.(day.shown)}
</div>

<style>
  /* On a phone the greeting takes the whole sky: the sun and the moon climb beside it. */
  @media (max-width: 767px) {
    .lake .sunpos {
      transform: translate(982px, calc(var(--sy) - 52px));
    }
  }
  .windows-on-water {
    opacity: calc(var(--n) * 0.8);
    animation: none;
  }
  .double {
    opacity: 0.1;
    transition: opacity 0.9s;
  }
  .double.lit {
    opacity: 0.9;
  }
  .blaze {
    opacity: calc(0.25 + var(--n) * 0.75);
  }
  .flames {
    transform: scale(calc(0.7 + var(--n) * 0.5));
  }
  .flame {
    animation: flame 0.9s ease-in-out infinite alternate;
  }
  .late {
    animation-duration: 0.7s;
    animation-delay: -0.4s;
  }
  .spark-up {
    animation: spark-up 3s ease-out infinite;
  }
  :global([data-resting]) :is(.flame, .spark-up) {
    animation-play-state: paused;
  }
  @keyframes flame {
    from {
      transform: scale(1, 0.9) skewX(-4deg);
    }
    to {
      transform: scale(0.92, 1.1) skewX(5deg);
    }
  }
  @keyframes spark-up {
    0% {
      transform: none;
      opacity: 0;
    }
    15% {
      opacity: 1;
    }
    100% {
      transform: translate(14px, -74px);
      opacity: 0;
    }
  }
</style>
