<script module lang="ts">
  import Mini from "./Mini.svelte";

  export { Mini };
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { lidPath, useAir } from "../../art/air.svelte";
  import { lookAt, lookStyle, useDay } from "../../art/day.svelte";
  import Falling from "../../art/Falling.svelte";
  import { landingSpots, plantHabits, type Plant } from "../../art/lake/plants";
  import { pauseOffScreen } from "../../art/pause";
  import { FAIR, under } from "../../art/weather";
  import type { SceneProps } from "../../look.svelte";
  import { domeOpen, HOURS, LAND, lightAt, overhead } from "./day";
  import Observatory from "./Observatory.svelte";
  import { cloudBank, starDust } from "./star";
  import StarFlower from "./StarFlower.svelte";

  /** A mountain observatory above a sea of clouds. Habits are crystals on its meadow that open into stars. */
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const above = $derived(overhead(now));
  /** How much of the sky is seen from up here. */
  const sky = $derived(1 - Math.max(above, now.fog * 0.5, air.closed * 0.14));
  const look = $derived.by(() => {
    const { night, colours } = lookAt(HOURS, day.shown);
    // The light words need a deep sky: the fog itself lies over the clouds.
    return { night, colours: under(colours, { ...now, cover: now.cover * (0.5 + above * 0.22), fog: now.fog * 0.45 }, LAND, night) };
  });
  const light = $derived(lightAt(day.shown));
  /** Nobody opens a telescope in the wet. */
  const open = $derived(domeOpen(look.night) * (1 - Math.max(above, now.fog)));
  const starlight = $derived(Math.max(0, (look.night - 0.3) / 0.7) ** 1.4 * sky);
  const lampsLit = $derived(look.night > 0.3 || above > 0.5 || now.fog > 0.5);

  const plants = $derived(plantHabits(habits));
  /** Open stars closer than this become a constellation. */
  const REACH = 300;
  const threads = $derived.by(() => {
    const tips = landingSpots(plants);
    return tips.slice(1).flatMap((to, i) => {
      const from = tips[i]!;
      return to.x - from.x < REACH ? [{ id: `${from.id}-${to.id}`, from, to }] : [];
    });
  });

  const wide = (random: () => number) => ({ x: random() * 1440, y: random() ** 1.3 * 330 });
  /** Closer to the middle of the band than to its edges. */
  const band = (random: () => number) => ({ x: (random() - 0.5) * 1300, y: (random() + random() + random() - 1.5) * 104 });
  const SKY_DUST = starDust(4, 170, wide);
  const SKY_STARS = starDust(8, 46, wide);
  const BAND_DUST = starDust(15, 420, band);
  const BAND_STARS = starDust(16, 60, band);
  const TWINKLES = [
    { x: 548, y: 66, r: 2.1 },
    { x: 706, y: 34, r: 1.7 },
    { x: 808, y: 150, r: 2 },
    { x: 1052, y: 70, r: 2.6 },
    { x: 1188, y: 150, r: 2 },
    { x: 1296, y: 52, r: 2.4 },
    { x: 1398, y: 118, r: 1.8 },
    { x: 640, y: 226, r: 1.7 },
    { x: 96, y: 232, r: 1.7 },
    { x: 402, y: 244, r: 1.6 },
  ];

  /** The cloud sea from the horizon to the foot of the mountain. */
  const BANKS = [
    { d: cloudBank(3, 300, 62, 460), y: 270, seconds: 82, rises: 44 },
    { d: cloudBank(7, 324, 92, 470), y: 284, seconds: 66, rises: 46 },
    { d: cloudBank(21, 354, 128, 480), y: 306, seconds: 54, rises: 46 },
    { d: cloudBank(12, 396, 160, 500), y: 336, seconds: 44, rises: 26 },
  ];
  const LIDS = [
    { path: lidPath({ seed: 51, y: 92, widest: 380 }), seconds: 88, fill: "color-mix(in srgb, var(--s2), var(--c3) 34%)" },
    { path: lidPath({ seed: 6, y: 50, widest: 320 }), seconds: 68, fill: "color-mix(in srgb, var(--s1), var(--c3) 30%)" },
    { path: lidPath({ seed: 38, y: 10, widest: 260 }), seconds: 104, fill: "color-mix(in srgb, var(--s1), var(--c3) 12%)" },
  ];
  /** Lightning inside the sea of clouds, one heap after another. */
  const STRIKES = [
    { x: 250, y: 300, rx: 250, ry: 92, delay: 0 },
    { x: 560, y: 312, rx: 210, ry: 78, delay: -4.6 },
    { x: 60, y: 330, rx: 190, ry: 74, delay: -8.9 },
  ];
  const MIST = [
    { x: 420, y: 408, rx: 700, ry: 50, seconds: 58 },
    { x: 1050, y: 392, rx: 620, ry: 62, seconds: 72 },
    { x: 940, y: 318, rx: 420, ry: 44, seconds: 64 },
  ];
  const LAMPS = [
    { x: 862, y: 322 },
    { x: 806, y: 344 },
    { x: 838, y: 368 },
    { x: 764, y: 392 },
  ];
  /** Dark against the day's sky, moonlit at night. */
  const IBEX = "color-mix(in srgb, #1c2a63, var(--sn) calc(var(--n) * 70%))";
  const TUFTS = [40, 128, 216, 300, 388, 470, 556, 640, 742, 830, 918, 1000, 1092, 1180, 1262, 1350, 1420];
  const STONES = [
    { x: 24, y: 468, scale: 1.5 },
    { x: 236, y: 500, scale: 1 },
    { x: 452, y: 482, scale: 0.8 },
    { x: 688, y: 500, scale: 1.2 },
    { x: 948, y: 484, scale: 0.8 },
    { x: 1156, y: 502, scale: 1.1 },
    { x: 1412, y: 462, scale: 1.7 },
  ];
</script>

{#snippet crystal({ habit, x, y, scale, isOpen, growth, delay }: Plant)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-32" y="-135" width="64" height="140" fill="transparent" />
      <ellipse cy="3" rx="30" ry="5" fill="#0a1230" opacity=".28" />
      <StarFlower type={habit.flower} color={habit.c} bloom={isOpen} {growth} {delay} />
    </g>
  </g>
{/snippet}

{#snippet bank(i: number)}
  {const { d, seconds, rises } = BANKS[i]!}
  <g transform="translate(0 {(-rises * air.closed).toFixed(1)})">
    <g class="cloud" style:animation-duration="{seconds}s">
      <path {d} fill="url(#{id}-bank{i})" />
      <path {d} transform="translate(12 13)" fill="var(--c3)" opacity=".22" />
    </g>
  </g>
{/snippet}

<div class="lake" style="{lookStyle(look)};--sx:{light.x.toFixed(1)}px;--sy:{light.y.toFixed(1)}px">
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-sky" x2="0" y2="1">
        <stop stop-color="var(--s1)" />
        <stop offset=".4" stop-color="var(--s2)" />
        <stop offset=".66" stop-color="var(--s3)" />
      </linearGradient>
      <radialGradient id="{id}-sun">
        <stop stop-color="#fff6dd" stop-opacity=".9" />
        <stop offset=".22" stop-color="#ffefd0" stop-opacity=".42" />
        <stop offset=".55" stop-color="#ffe9c2" stop-opacity=".12" />
        <stop offset="1" stop-color="#ffe9c2" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-moon">
        <stop stop-color="#c9d8ff" stop-opacity=".5" />
        <stop offset=".45" stop-color="#c9d8ff" stop-opacity=".14" />
        <stop offset="1" stop-color="#c9d8ff" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-way">
        <stop stop-color="#cfdcff" stop-opacity=".5" />
        <stop offset=".5" stop-color="#8fa3ee" stop-opacity=".22" />
        <stop offset="1" stop-color="#8fa3ee" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-rose">
        <stop stop-color="#e2b8f2" stop-opacity=".5" />
        <stop offset="1" stop-color="#b79af0" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-rift">
        <stop stop-color="var(--s1)" stop-opacity=".62" />
        <stop offset="1" stop-color="var(--s1)" stop-opacity="0" />
      </radialGradient>
      {#each BANKS as { y }, i (y)}
        <linearGradient id="{id}-bank{i}" gradientUnits="userSpaceOnUse" x1="0" y1={y} x2="0" y2={y + 90 + i * 14}>
          <stop stop-color="color-mix(in srgb, var(--c1), var(--c2) {60 - i * 20}%)" />
          <stop offset=".45" stop-color="var(--c2)" />
          <stop offset="1" stop-color="var(--c3)" />
        </linearGradient>
      {/each}
      <radialGradient id="{id}-strike"><stop stop-color="#f4f2ff" stop-opacity=".95" /><stop offset=".4" stop-color="#c3c8ff" stop-opacity=".5" /><stop offset="1" stop-color="#a9b2ff" stop-opacity="0" /></radialGradient>
      <radialGradient id="{id}-mist"><stop stop-color="color-mix(in srgb, var(--c1), var(--c2) 40%)" stop-opacity=".9" /><stop offset="1" stop-color="var(--c2)" stop-opacity="0" /></radialGradient>
      <linearGradient id="{id}-meadow" x2="0" y2="1">
        <stop stop-color="var(--g1)" />
        <stop offset="1" stop-color="var(--g2)" />
      </linearGradient>
      <radialGradient id="{id}-lamp">
        <stop stop-color="#ffdf9e" stop-opacity=".95" />
        <stop offset=".4" stop-color="#ffd98c" stop-opacity=".34" />
        <stop offset="1" stop-color="#ffd98c" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="{id}-tail" x1="1" x2="0">
        <stop stop-color="#fff" />
        <stop offset=".3" stop-color="#bcd0ff" stop-opacity=".55" />
        <stop offset="1" stop-color="#bcd0ff" stop-opacity="0" />
      </linearGradient>
    </defs>

    <!-- Sky -->
    <rect width="1440" height="510" fill="url(#{id}-sky)" />
    {#if starlight > 0}
      <g opacity={starlight} stroke-linecap="round" fill="none">
        <g transform="translate(1090 84) rotate(-21)">
          <ellipse rx="700" ry="128" fill="url(#{id}-way)" />
          <ellipse cx="120" cy="-8" rx="360" ry="74" fill="url(#{id}-way)" />
          <ellipse cx="-150" cy="14" rx="250" ry="50" fill="url(#{id}-rose)" />
          <ellipse cx="290" cy="6" rx="190" ry="44" fill="url(#{id}-rose)" />
          <ellipse cx="60" cy="8" rx="340" ry="17" fill="url(#{id}-rift)" transform="rotate(-2)" />
          <ellipse cx="-200" cy="-6" rx="200" ry="12" fill="url(#{id}-rift)" transform="rotate(3)" />
          <path d={BAND_DUST} stroke="#e6edff" stroke-width="1.3" opacity=".75" />
          <path d={BAND_STARS} stroke="#fff" stroke-width="2.3" opacity=".9" />
        </g>
        <path d={SKY_DUST} stroke="#c9d6ff" stroke-width="1.4" opacity=".7" />
        <path d={SKY_STARS} stroke="#fff" stroke-width="2.2" opacity=".85" />
        {#each TWINKLES as { x, y, r }, i (x)}<circle class="tw" cx={x} cy={y} {r} fill="#fff" style:animation-delay="{-i * 0.8}s" />{/each}
        <g class="comet">
          <path d="M0 0L-170 -5Q-176 0 -170 5Z" fill="url(#{id}-tail)" />
          <circle r="3.4" fill="#fff" />
        </g>
      </g>
    {/if}
    <g class="sunpos" opacity={sky}>
      {#if light.isSun}
        <circle r="250" fill="url(#{id}-sun)" />
        <circle r="27" fill="#fffaf0" />
      {:else}
        <circle r="150" fill="url(#{id}-moon)" />
        <path d="M7 -27A28 28 0 1 0 27 8A23 23 0 1 1 7 -27Z" fill="#fdf3d2" />
      {/if}
    </g>

    {#if above > 0}
      <g opacity={above} transform="translate(0 {(above - 1) * 70})">
        {#each LIDS as { path, seconds, fill } (seconds)}<path class="cloud" d={path} {fill} style:animation-duration="{seconds}s" />{/each}
      </g>
    {/if}

    <!-- Peaks that stand out of the cloud sea -->
    <path d="M250 340L330 286L352 294L398 250L420 262L446 236L488 280L512 270L556 300L640 340Z" fill="var(--p1)" />
    <path d="M398 250L420 262L446 236L488 280L466 276L450 258L436 278L420 272L402 284L384 264Z" fill="var(--sn)" opacity=".7" />
    <path d="M-30 350L30 292L62 304L104 268L150 312L196 330L240 350Z" fill="var(--p1)" />
    <path d="M104 268L150 312L128 304L112 290L98 304L84 300L78 290Z" fill="var(--sn)" opacity=".7" />
    {@render bank(0)}
    <path d="M150 400L220 336L246 340L288 296L304 304L326 280L366 320L384 316L420 350L470 400Z" fill="var(--p2)" />
    <path d="M288 296L304 304L326 280L366 320L346 316L330 304L318 322L304 316L290 328L268 316Z" fill="var(--sn)" opacity=".85" />
    <g class="eagle" opacity={Math.max(0, 1 - look.night * 2.4) * sky}>
      <path d="M0 0Q-9 -9 -24 -7Q-12 -4 -5 3L0 6L5 3Q12 -4 24 -7Q9 -9 0 0Z" fill="var(--r2)" />
    </g>
    {@render bank(1)}
    {#if now.thunder > 0.5}
      {#each STRIKES as { x, y, rx, ry, delay } (x)}<ellipse class="strike" cx={x} cy={y} {rx} {ry} fill="url(#{id}-strike)" style:animation-delay="{delay}s" />{/each}
    {/if}
    {@render bank(2)}

    <!-- The mountain -->
    <path d="M500 450L560 414L606 404L640 380L690 366L722 340L764 330L786 303H1070L1104 286L1132 256L1158 250L1204 204L1226 196L1246 208L1300 138L1322 150L1352 112L1392 158L1412 150L1470 196V520H500Z" fill="var(--r1)" />
    <g fill="var(--r2)">
      <path d="M786 303L812 330L800 352L842 380L850 440H930L904 392L926 362L900 330L920 303Z" opacity=".5" />
      <path d="M690 366L722 340L738 372L716 396L742 440H640L676 404Z" opacity=".55" />
      <path d="M1070 303L1104 286L1132 256L1126 300L1150 340L1128 440H1010L1050 372L1034 336Z" opacity=".6" />
      <path d="M1226 196L1246 208L1300 138L1292 214L1322 268L1296 330L1330 440H1150L1212 352L1196 296L1232 246Z" opacity=".78" />
      <path d="M1352 112L1392 158L1412 150L1470 196V440H1390L1418 352L1376 282L1392 226L1360 174Z" opacity=".78" />
      <path d="M1132 256L1158 250L1204 204L1186 262L1204 300L1172 372L1160 330L1172 288Z" opacity=".4" />
    </g>
    <g fill="var(--sn)">
      <path d="M1300 138L1322 150L1352 112L1392 158L1412 150L1470 196V226L1440 208L1426 224L1400 196L1384 212L1362 176L1346 206L1330 190L1312 222L1300 196L1280 214L1272 176Z" />
      <path d="M1204 204L1226 196L1246 208L1238 226L1226 218L1212 242L1200 232L1180 246L1186 222Z" opacity=".92" />
      <path d="M1104 286L1132 256L1158 250L1148 266L1134 268L1118 286Z" opacity=".75" />
    </g>
    <path d="M1300 138L1322 150L1352 112L1360 174L1346 206L1330 190L1312 222L1300 196Z" fill="var(--r2)" opacity=".16" />
    <!-- An ibex keeps the watch on the crag -->
    <g transform="translate(1217 197) scale(.96)" fill={IBEX}>
      <path d="M-13 -13Q-4 -17 7 -14L13 -21L19 -20L23 -16L18 -14L13 -8L11 -5V4H8.5V-4H-6V4H-8.5V-5L-13 -8Z" />
      <path d="M14 -21Q10 -33 0 -34Q8 -29 11 -20M16.5 -21Q14 -34 5 -37Q12 -30 14 -20" fill="none" stroke={IBEX} stroke-width="2.2" />
    </g>

    <!-- The way up -->
    <path d="M880 303Q884 318 846 328Q800 340 830 360Q862 382 784 398Q720 412 730 440H790Q780 418 836 404Q912 384 872 360Q846 342 884 330Q916 318 902 303Z" fill="var(--sn)" opacity=".34" />
    <g transform="translate(905 304)"><Observatory {open} /></g>
    {#each LAMPS as { x, y }, i (i)}
      <path d="M{x} {y}v-13" stroke="var(--r2)" stroke-width="2" />
      {#if lampsLit}<circle class="tw lamp-glow" cx={x} cy={y - 15} r="20" fill="url(#{id}-lamp)" style:animation-delay="{-i}s" />{/if}
      <circle cx={x} cy={y - 15} r="3" fill={lampsLit ? "#ffe6ae" : "var(--b1)"} />
    {/each}
    <!-- The astronomer with a lantern, beside the telescope for the terrace -->
    <g transform="translate(803 303)">
      <path d="M-22 0L-14 -17M-8 0L-14 -17M-15 0V-17" stroke="var(--r2)" stroke-width="1.8" stroke-linecap="round" />
      <path d="M-27 -27L-5 -15L-7.5 -10.5L-29.5 -22.5Z" fill="var(--b1)" />
      <path d="M-29 -29L-25 -26.5L-28.5 -20.5L-32 -22.5Z" fill="var(--b2)" />
      <path d="M-1 0L1 -15Q4 -20 8 -15L11 0Z" fill="#c9606a" />
      <path d="M1.5 -15Q5 -12.5 9 -15L10 -11.5Q5 -9.5 1 -11.5Z" fill="#f2c56e" />
      <circle cx="4.7" cy="-20" r="4.6" fill="#f0cdb0" />
      <path d="M-.4 -21A5.2 5.2 0 0 1 9.9 -21Q5 -23.5 -.4 -21ZM4.5 -26.5a1.8 1.8 0 1 1 .1 0Z" fill="#3e4f94" />
      <path d="M9 -12L17 -9" stroke="#c9606a" stroke-width="3" stroke-linecap="round" />
      <g class="sway lantern">
        <circle class="lantern-light" cy="7" r="38" fill="url(#{id}-lamp)" />
        <path d="M0 0V3" stroke="var(--r2)" stroke-width="1.3" />
        <rect x="-3" y="3" width="6" height="7.5" rx="1.5" fill="#ffe6ae" />
      </g>
    </g>
    {@render bank(3)}

    <!-- The meadow where the habits stand -->
    <path d="M-10 428L60 420L150 432L250 418L340 426L430 412L520 418L610 404L700 414L800 408L900 418L1010 406L1120 414L1230 398L1330 404L1450 386V520H-10Z" fill="url(#{id}-meadow)" />
    <path d="M60 420L150 432L120 446L40 438ZM430 412L520 418L500 430L420 424ZM1010 406L1120 414L1090 426L1000 418ZM1230 398L1330 404L1310 418L1240 412Z" fill="var(--r1)" opacity=".5" />
    {#if now.fog > 0.02}
      <g opacity={now.fog}>{#each MIST as { x, y, rx, ry, seconds } (x)}<ellipse class="cloud" cx={x} cy={y} {rx} {ry} fill="url(#{id}-mist)" style:animation-duration="{seconds}s" />{/each}</g>
    {/if}
    {#each threads as { id: thread, from, to } (thread)}
      <path class="thread" d="M{from.x} {from.y}L{to.x} {to.y}" stroke="#dbe5ff" stroke-width="1.5" />
    {/each}
    {#each plants as plant (plant.habit.id)}{#if plant.isBack}{@render crystal(plant)}{/if}{/each}

    <path d="M-10 470L90 462L210 474L340 464L480 472L600 462L740 474L880 464L1020 474L1160 462L1300 470L1450 456V520H-10Z" fill="var(--g2)" />
    {#each STONES as { x, y, scale } (x)}
      <g transform="translate({x} {y}) scale({scale})">
        <path d="M-26 8L-20 -8L-4 -15L14 -10L26 8Z" fill="var(--r2)" />
        <path d="M-20 -8L-4 -15L14 -10L-2 -5L-8 8H-26Z" fill="var(--r1)" />
      </g>
    {/each}
    <g stroke="var(--p1)" opacity=".5" stroke-width="1.7" stroke-linecap="round" fill="none">
      {#each TUFTS as x, i (x)}<path transform="translate({x} {i % 2 ? 508 : 456})" d="M-6 0L-10 -11M0 0L-1 -16M5 0L10 -12" />{/each}
    </g>
    {#each plants as plant (plant.habit.id)}{#if !plant.isBack}{@render crystal(plant)}{/if}{/each}
  </svg>
  <Falling weather={{ ...now, thunder: 0 }} night={look.night} rain="#e3eaff" />
  {@render children?.(day.shown)}
</div>

<style>
  /* On a phone the greeting takes the whole sky: the sun and the moon climb beside it. */
  @media (max-width: 767px) {
    .lake .sunpos {
      transform: translate(980px, calc(var(--sy) - 38px));
    }
  }
  .comet {
    animation: comet 26s linear infinite;
  }
  .eagle {
    animation: eagle 38s ease-in-out infinite alternate;
  }
  .strike {
    opacity: 0;
    animation: strike 13s linear infinite;
  }
  .lantern {
    animation-name: lantern;
    animation-duration: 3.4s;
  }
  .lantern-light {
    opacity: calc(var(--n) * 0.85);
  }
  .lamp-glow {
    animation-name: lamp-glow;
  }
  .thread {
    opacity: 0.6;
    animation: thread 1.6s ease-out 1.1s backwards;
  }
  :global([data-resting]) :is(.comet, .eagle) {
    animation-play-state: paused;
  }
  @keyframes comet {
    0%,
    62% {
      transform: translate(1500px, 20px) rotate(160deg);
      opacity: 0;
    }
    66% {
      opacity: 1;
    }
    84% {
      opacity: 0.9;
    }
    92%,
    100% {
      transform: translate(560px, 362px) rotate(160deg);
      opacity: 0;
    }
  }
  @keyframes eagle {
    0% {
      transform: translate(470px, 250px) scale(0.8);
    }
    40% {
      transform: translate(650px, 206px) scale(0.95);
    }
    70% {
      transform: translate(700px, 236px) scale(0.9);
    }
    100% {
      transform: translate(560px, 262px) scale(0.75);
    }
  }
  @keyframes strike {
    0%,
    60%,
    68%,
    100% {
      opacity: 0;
    }
    61.5% {
      opacity: 0.9;
    }
    63% {
      opacity: 0.25;
    }
    64.5% {
      opacity: 0.7;
    }
  }
  @keyframes lantern {
    from {
      transform: translate(17px, -9px) rotate(-7deg);
    }
    to {
      transform: translate(17px, -9px) rotate(9deg);
    }
  }
  @keyframes lamp-glow {
    from {
      opacity: 0.6;
    }
    to {
      opacity: 1;
    }
  }
  @keyframes thread {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .strike {
      animation: none;
    }
  }
</style>
