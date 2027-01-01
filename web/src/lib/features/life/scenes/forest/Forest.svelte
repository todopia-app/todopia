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
  import { limb } from "../limb";
  import Fox from "./Fox.svelte";
  import Mushroom from "./Mushroom.svelte";
  import Oak from "./Oak.svelte";
  import Stag from "./Stag.svelte";
  import { barkPath, canopy, farTrunks, flecks, frond, highLeaves, lightAt, LOOKS, lowLeaves, MIDDLE, NEAREST, rimsPath, trunksPath } from "./woods";

  // A clearing in an old wood. By day the light falls through the leaves on a pool where a stag grazes; at night the moon
  // stands there, foxfire shines on the oak, and an owl looks out of its hollow. Every habit is a mushroom in the moss.
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const clear = $derived(lookAt(LOOKS, shown));
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const LAND = ["g1", "g2", "g3", "t1"] as const;
  const look = $derived.by(() => {
    // The light words need the dark air under the leaves: what fog there is lies lower, between the trunks.
    const colours = under(clear.colours, { ...now, fog: now.fog * 0.35 }, LAND, clear.night);
    // No sky is seen from here, so leaves and trunks go only half as grey.
    for (const part of ["leaf1", "leaf2", "t2", "t3", "bark", "s1"] as const) colours[part] = mix(colours[part], clear.colours[part], 0.5);
    // The far trunks stand in that air and take its colour.
    colours.t1 = mix(colours.t1, mix(colours.s2, colours.t2, 0.45), now.cover * (0.7 - now.snow * 0.2));
    return { ...clear, colours };
  });
  const light = $derived(lightAt(shown));
  const plants = $derived(plantHabits(habits));
  const night = $derived(look.night);

  const FAR = trunksPath(farTrunks(24, -10, 1450, 3, 17, 326));
  const FARTHER = trunksPath(farTrunks(30, -10, 1450, 8, 9, 312));
  const MIDDLE_TRUNKS = trunksPath(MIDDLE);
  const RIMS = rimsPath(MIDDLE, 930);
  const BARK = barkPath(MIDDLE, 5);
  const NEAR_TRUNKS = trunksPath(NEAREST);
  const BRANCHES = [
    limb([688, 176, 13], [722, 156, 9], [752, 128, 6.5], [790, 116, 4], [822, 98, 0.8]),
    limb([744, 136, 5], [764, 142, 3.4], [786, 138, 0.6]),
    limb([1126, 204, 11], [1096, 180, 7.5], [1074, 150, 5], [1046, 138, 3], [1030, 118, 0.6]),
    limb([400, 240, 10], [430, 214, 6], [452, 206, 3], [468, 190, 0.6]),
  ].join("");
  const HIGH = canopy(highLeaves, 40, 4);
  const HIGH_FLECKS = flecks(highLeaves, 44, 5);
  const LOW = canopy(lowLeaves, 34, 12);
  const LOW_FLECKS = flecks(lowLeaves, 26, 6);

  const random = seeded(17);
  const tenth = (value: number) => Math.round(value * 10) / 10;
  const tufts = Array.from({ length: 34 }, () => ({ x: tenth(random() * 1440), y: tenth(456 + random() * 52), scale: tenth(0.7 + random() * 0.7) }));
  /** From the gap in the leaves to the ground. */
  const SHAFTS = [
    { d: "M905 -20L930 -20L742 372L640 372Z", strength: 0.5, seconds: 9 },
    { d: "M932 -20L950 -20L850 384L786 384Z", strength: 0.7, seconds: 7 },
    { d: "M950 -20L974 -20L968 392L884 392Z", strength: 0.55, seconds: 11 },
    { d: "M974 -20L990 -20L1068 388L1010 388Z", strength: 0.6, seconds: 8 }
  ];
  const FERNS = [
    { x: 160, y: 388, scale: 0.6 },
    { x: 1052, y: 404, scale: 0.6 },
    { x: 1392, y: 414, scale: 0.8 },
  ];
  const LONG = frond(96, 58);
  const SHORT = frond(74, 60, 9);
  const STONES = [
    { x: 512, y: 408, r: 19 },
    { x: 556, y: 415, r: 11 },
    { x: 742, y: 383, r: 10 },
    { x: 1034, y: 414, r: 13 },
  ];
  const FIREFLIES = [
    { x: 150, y: 392 },
    { x: 300, y: 330 },
    { x: 452, y: 372 },
    { x: 596, y: 320 },
    { x: 700, y: 404 },
    { x: 772, y: 296 },
    { x: 900, y: 352 },
    { x: 1012, y: 300 },
    { x: 1090, y: 392 },
    { x: 1330, y: 340 },
    { x: 1402, y: 410 },
    { x: 380, y: 432 }
  ];
  const RINGS = [[520, 398, 0.8], [622, 412], [706, 398, 0.8], [770, 420, 1.1], [846, 402], [930, 416, 1.1], [1010, 400, 0.9], [1076, 414]] as const;
  /** Mist winds between the trunks in long tongues: behind the middle ones, then round their feet. */
  const MISTS = [
    { d: "M-120 262C0 236 110 268 230 254S420 222 560 246S760 276 900 250S1130 226 1260 250S1460 262 1560 240V372H-120Z", seconds: 71 },
    { d: "M-120 318C40 296 150 330 300 312S520 292 680 318S900 334 1040 308S1300 300 1560 322V404H-120Z", seconds: 53 },
  ];
  /** Somebody looks out between the trunks at night. */
  const EYES = [
    { x: 306, y: 300, r: 3 },
    { x: 648, y: 286, r: 2.4 },
    { x: 1398, y: 256, r: 3.4 }
  ];
</script>

{#snippet mist(i: number)}
  {#if now.fog > 0.05}<g opacity={now.fog}><path class="cloud" d={MISTS[i]!.d} fill="url(#{id}-tongue)" style:animation-duration="{MISTS[i]!.seconds}s" /></g>{/if}
{/snippet}

{#snippet fern(x: number, y: number, scale: number, colour: string)}
  <g transform="translate({x} {y}) scale({scale})" fill={colour}>
    <path d={LONG} /><path d={LONG} transform="scale(-1 1)" /><path d={SHORT} transform="rotate(-30)" /><path d={SHORT} transform="scale(-1 1) rotate(-26)" /><path d={SHORT} transform="rotate(16)" />
  </g>
{/snippet}

{#snippet mushroom({ habit, x, y, scale, isOpen, growth, delay }: Plant)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-40" y="-118" width="80" height="130" fill="transparent" />
      <Mushroom type={habit.flower} color={habit.c} share={Math.min(1, habit.val / habit.goal)} {isOpen} {growth} {delay} />
    </g>
  </g>
{/snippet}

<div class="lake" style="{lookStyle(look)};--open:{air.open.toFixed(3)};--fo-snow:{now.snow.toFixed(3)}">
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-air" x2="0" y2="1"><stop offset=".3" stop-color="var(--s1)" /><stop offset=".72" stop-color="var(--s2)" /></linearGradient>
      <radialGradient id="{id}-gap"><stop stop-color="var(--gap)" stop-opacity=".95" /><stop offset=".4" stop-color="var(--gap)" stop-opacity=".45" /><stop offset="1" stop-color="var(--gap)" stop-opacity="0" /></radialGradient>
      <linearGradient id="{id}-shaft" x2="0" y2="1"><stop stop-color="var(--gap)" stop-opacity=".7" /><stop offset="1" stop-color="var(--gap)" stop-opacity="0" /></linearGradient>
      <linearGradient id="{id}-glitter" x2="0" y2="1"><stop stop-color="var(--gap)" stop-opacity=".85" /><stop offset="1" stop-color="var(--gap)" stop-opacity="0" /></linearGradient>
      <linearGradient id="{id}-mirror" x2="0" y2="1"><stop stop-color="var(--t2)" stop-opacity=".42" /><stop offset="1" stop-color="var(--t2)" stop-opacity="0" /></linearGradient>
      <linearGradient id="{id}-mist" x2="0" y2="1"><stop stop-color="var(--mist)" stop-opacity="0" /><stop offset=".7" stop-color="var(--mist)" stop-opacity=".62" /><stop offset="1" stop-color="var(--mist)" stop-opacity=".2" /></linearGradient>
      <linearGradient id="{id}-tongue" x2="0" y2="1"><stop stop-color="var(--mist)" stop-opacity=".3" /><stop offset=".45" stop-color="var(--mist)" stop-opacity=".66" /><stop offset="1" stop-color="var(--mist)" stop-opacity="0" /></linearGradient>
      <radialGradient id="{id}-calm" cx=".18" cy=".3" r=".78"><stop offset=".35" stop-color="var(--s1)" stop-opacity=".86" /><stop offset="1" stop-color="var(--s1)" stop-opacity="0" /></radialGradient>
      <linearGradient id="{id}-hush" x2="0" y2="1"><stop offset=".45" stop-color="var(--s1)" stop-opacity=".82" /><stop offset="1" stop-color="var(--s1)" stop-opacity="0" /></linearGradient>
      <linearGradient id="{id}-water" x2="0" y2="1"><stop stop-color="var(--w1)" /><stop offset="1" stop-color="var(--w2)" /></linearGradient>
      <linearGradient id="{id}-bank" x2="0" y2="1"><stop stop-color="var(--g3)" /><stop offset="1" stop-color="var(--g4)" /></linearGradient>
      <linearGradient id="{id}-back" x2="0" y2="1"><stop stop-color="var(--g1)" /><stop offset="1" stop-color="var(--g2)" /></linearGradient>
    </defs>

    <!-- Air, and the light in the gap -->
    <rect width="1440" height="510" fill="url(#{id}-air)" />
    <g class="disc" style:--lx="{light.x.toFixed(1)}px" style:--ly="{light.y.toFixed(1)}px">
      <!-- Under clouds the gap is only grey light. -->
      <ellipse rx="300" ry="270" fill="url(#{id}-gap)" opacity={0.42 + air.open * 0.58} />
      <g opacity={air.open}>{#if light.isSun}<circle r="33" fill="#fffbe0" opacity=".95" />
      {:else}<circle r="30" fill="#eef7ee" /><g fill="#c3d8d4" opacity=".7"><circle cx="-9" cy="-7" r="6" /><circle cx="9" cy="6" r="8" /><circle cx="10" cy="-13" r="3.6" /></g>{/if}</g>
    </g>
    <Bolt d="M944 -10L916 78L934 84L896 176L922 196L890 300L940 190L914 172L954 80L934 74L966 -10Z" thunder={now.thunder} colour="#f2fbff" />

    <!-- Trunks that fade into the mist, the farthest first -->
    <path d={FARTHER} fill="var(--t1)" opacity=".45" />
    <path d={FAR} fill="var(--t1)" />
    <path d="M-10 326C60 296 130 316 190 306S330 292 410 312S560 300 640 316S790 330 860 322S1010 300 1090 314S1260 296 1330 310S1420 300 1450 312V400H-10Z" fill="var(--t1)" />
    <g class="cloud slow-mist"><rect x="-80" y="226" width="1600" height="120" fill="url(#{id}-mist)" /></g>
    {@render mist(0)}
    {#each EYES as { x, y, r }, i (x)}
      <g class="blink" style:animation-delay="{-i * 2.3}s"><g opacity={Math.max(0, night - 0.5) * 2} fill="#ffe07a"><circle cx={x - r * 1.7} cy={y} {r} /><circle cx={x + r * 1.7} cy={y} {r} /></g></g>
    {/each}
    <path d={MIDDLE_TRUNKS} fill="var(--t2)" />
    {#if now.snow > 0}<path class="fo-snow" d={BRANCHES} transform="translate(0 -3.500)" />{/if}
    <path d={BRANCHES} fill="var(--t2)" />
    <path d={BARK} fill="none" stroke="var(--t3)" stroke-width="2" stroke-linecap="round" opacity=".42" />
    <path d={RIMS} fill="var(--gap)" opacity={(0.3 - night * 0.12) * (0.35 + air.open * 0.65)} />
    {@render mist(1)}

    <!-- Dusk under the leaves where the greeting stands -->
    <rect width="900" height="330" fill="url(#{id}-calm)" />
    <rect width="820" height="230" fill="url(#{id}-calm)" opacity=".7" />

    <!-- Light that falls through -->
    <g opacity={(night > 0.6 ? 0.3 : 0.85 - night * 0.6) * air.open}>
      {#each SHAFTS as { d, strength, seconds } (d)}<g opacity={strength}><path class="shaft" {d} fill="url(#{id}-shaft)" style:animation-duration="{seconds}s" /></g>{/each}
    </g>

    <rect class="hush" width="1440" height="236" fill="url(#{id}-hush)" />

    <!-- The far side of the pool, and the stag in the light -->
    <path d="M-10 366C120 344 260 352 380 356S600 350 700 356S880 362 980 358S1240 350 1450 372V470H-10Z" fill="url(#{id}-back)" />
    {#each FERNS.slice(0, 1) as { x, y, scale } (x)}{@render fern(x, y, scale, "var(--g3)")}{/each}
    <ellipse class="sunlit" cx="850" cy="372" rx="190" ry="17" fill="url(#{id}-gap)" />
    <path d="M700 372Q706 360 709 351Q711 362 713 372Q718 362 722 356Q720 366 722 373ZM946 372Q950 362 948 354Q955 362 957 372Q962 364 968 360Q963 368 965 373Z" fill="var(--g1)" />
    <ellipse cx="868" cy="374" rx="42" ry="4.5" fill="var(--g4)" opacity=".3" />
    <g transform="translate(866 374) scale(-.86 .86)"><Stag /></g>
    <path d="M352 400C430 378 560 384 660 381S800 378 900 383S1090 388 1180 410S1100 440 1000 436S700 436 560 424S300 420 352 400Z" fill="url(#{id}-water)" />
    <path d="M352 400C430 378 560 384 660 381S800 378 900 383S1090 388 1180 410Q1080 392 900 388T660 386T352 400Z" fill="var(--g4)" opacity=".35" />
    <!-- What the pool gives back: trunks, and the light between them -->
    <path d="M688 386H724Q721 396 723 404Q717 414 719 430H703Q706 416 699 408Q697 396 688 386ZM533 388H557Q554 398 556 406L551 420H542Q543 408 537 402ZM1096 393H1126Q1121 402 1123 410L1114 430H1103Q1106 416 1099 408Z" fill="url(#{id}-mirror)" />
    <path class="sunlit" d="M792 385H934Q922 392 926 398Q910 404 914 411Q898 416 900 423Q886 428 880 434H838Q832 428 826 424Q828 416 812 412Q816 404 802 399Q804 391 792 385Z" fill="url(#{id}-glitter)" />
    <g class="flow" stroke="#fff" stroke-width="1.500" stroke-linecap="round" opacity=".6"><path d="M606 398h30M842 402h54M822 414h38M884 420h26M1012 404h34M690 414h26" /></g>
    <ellipse class="ripple" cx="948" cy="412" rx="34" ry="4.500" fill="none" stroke="#fff" stroke-width="1.300" />

    <Rings at={RINGS} rain={now.rain} />

    <!-- The oak -->
    <g transform="translate(1238 414)"><Oak {night} /></g>
    <path d={HIGH} fill="var(--leaf1)" />
    <path d={HIGH_FLECKS} fill="var(--g2)" opacity=".7" />
    {#each FERNS.slice(1) as { x, y, scale } (x)}{@render fern(x, y, scale, "var(--g3)")}{/each}

    <!-- The fox on the bank -->
    <path d="M938 446C938 430 966 427 996 427S1052 430 1052 448Z" fill="var(--g2)" />
    <g transform="translate(990 430) scale(.86)"><Fox /></g>

    <!-- The moss where the habits grow -->
    <path d="M-10 404C120 386 300 398 460 420S760 440 900 438S1260 424 1450 402V520H-10Z" fill="var(--g2)" />
    {#each STONES as { x, y, r } (x)}
      <g transform="translate({x} {y})"><path d="M{-r} 5C{-r} {-r * 0.7} {r} {-r * 0.8} {r} 5Q0 {r * 0.6} {-r} 5Z" fill="color-mix(in srgb, #9aa08f, var(--t2) calc(18% + var(--n) * 58%))" /><path d="M{-r * 0.9} -1C{-r * 0.7} {-r * 0.62} {r * 0.5} {-r * 0.7} {r * 0.8} -2C{r * 0.2} {-r * 0.24} {-r * 0.3} 1 {-r * 0.9} -1Z" fill="var(--g1)" /></g>
    {/each}
    {#each plants as plant (plant.habit.id)}{#if plant.isBack}{@render mushroom(plant)}{/if}{/each}

    <path d="M-10 460C150 452 340 454 560 458S1000 468 1150 463S1380 456 1450 456V520H-10Z" fill="url(#{id}-bank)" />
    <g stroke="var(--g1)" opacity=".45" stroke-width="1.8" stroke-linecap="round" fill="none">
      {#each tufts as { x, y, scale }, i (i)}<path transform="translate({x} {y}) scale({scale})" d="M-6 0Q-7 -7 -10 -11M0 0Q0 -10 -2 -16M5 0Q7 -8 11 -12" />{/each}
    </g>
    <path d={NEAR_TRUNKS} fill="var(--t3)" />
    <path d={LOW} fill="var(--leaf2)" />
    <path d={LOW_FLECKS} fill="var(--leaf1)" />
    {#each plants as plant (plant.habit.id)}{#if !plant.isBack}{@render mushroom(plant)}{/if}{/each}
    {@render fern(4, 512, 0.86, "var(--g4)")}
    {@render fern(1436, 512, 0.94, "var(--g4)")}

    <!-- Pollen by day, fireflies at night -->
    <g class="air" opacity={Math.max(0, 0.8 - night * 2) * air.open} fill="#fffbd6">
      {#each FIREFLIES as { x, y }, i (x)}<circle class="ff" style:animation-delay="{-i * 1.1}s" cx={740 + (x % 330)} cy={y - 110} r="1.8" />{/each}
    </g>
    {#if night > 0.3}
      <g class="air" opacity={air.isWet ? 0 : (night - 0.3) * 1.4}>
        {#each FIREFLIES as { x, y }, i (x)}
          <g class="ff" style:animation-delay="{-i * 1.3}s"><circle cx={x} cy={y} r="8" fill="#e8f58a" opacity=".22" /><circle cx={x} cy={y} r="2.8" fill="#f6ffb0" /></g>
        {/each}
      </g>
    {/if}
  </svg>
  <Falling weather={now} {night} rain="#dcebe4" />
  {@render children?.(shown)}
</div>

<style>
  .disc {
    transform: translate(var(--lx), var(--ly));
  }
  .hush {
    display: none;
  }
  /* A phone's greeting reaches across the picture: the light stays below it and the leaves above are darker. */
  @media (max-width: 767px) {
    .disc {
      transform: translate(calc(var(--lx) + 30px), max(var(--ly), 222px));
    }
    .hush {
      display: block;
    }
  }
  .sunlit {
    opacity: calc((0.62 - var(--n) * 0.3) * (0.3 + var(--open) * 0.7));
  }
  .air {
    transition: opacity 1.4s;
  }
  /* What lies on a branch is its own shape a little higher, drawn behind it. */
  .fo-snow {
    fill: color-mix(in srgb, #fff, var(--g1) calc(10% + var(--n) * 50%));
    opacity: var(--fo-snow);
  }
  .slow-mist {
    animation-duration: 40s;
  }
  .shaft {
    animation: glimmer 9s ease-in-out infinite alternate;
  }
  .blink {
    animation: blink 6s step-end infinite;
  }
  .ripple {
    transform-origin: 948px 412px;
    animation: ripple 5.3s ease-out infinite;
  }
  :global([data-resting]) :is(.shaft, .blink, .ripple) {
    animation-play-state: paused;
  }
  @keyframes glimmer {
    from {
      opacity: 0.45;
    }
    to {
      opacity: 1;
    }
  }
  @keyframes blink {
    0%,
    100% {
      opacity: 1;
    }
    93% {
      opacity: 0;
    }
  }
  @keyframes ripple {
    from {
      opacity: 0.8;
      transform: scale(0.5);
    }
    to {
      opacity: 0;
      transform: scale(1.5);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .shaft,
    .blink,
    .ripple {
      animation: none;
    }
  }
</style>
