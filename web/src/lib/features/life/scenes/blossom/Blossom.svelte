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
  import { lookStyle, useDay } from "../../art/day.svelte";
  import Falling from "../../art/Falling.svelte";
  import { plantHabits, type Plant } from "../../art/lake/plants";
  import { pauseOffScreen } from "../../art/pause";
  import Rings from "../../art/Rings.svelte";
  import { FAIR, under } from "../../art/weather";
  import type { SceneProps } from "../../look.svelte";
  import { paler } from "../twilight";
  import Bonsai from "./Bonsai.svelte";
  import Koi from "./Koi.svelte";
  import { gardenAt, lightAt } from "./look";
  import { bars, cherry, puff, strewn } from "./petals";

  /** A Japanese garden in full bloom: a red bridge over a koi pond, a pagoda, Fuji far behind in the haze. */
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const look = $derived.by(() => {
    const garden = gardenAt(shown);
    // Snow lies on the moss and the pines, and on what the blossom turns to the sky.
    const colours = under(garden.colours, now, ["fuji", "snow", "hill", "pine", "g1", "g2", "g3", "c1"], garden.night * garden.dusk);
    colours.s1 = paler(colours.s1, { night: garden.night, dusk: garden.dusk, cover: now.cover });
    // The blossom is why one is here: it stays pink under any sky.
    for (const part of ["c2", "c3"] as const) colours[part] = mix(garden.colours[part], colours[part], 0.36);
    return { ...garden, colours };
  });
  const snow = $derived(mix("#ffffff", "#a79fd0", look.night));
  const fall = $derived(look.dusk < 0.5 ? { rain: "#5f6787", snow: "#ffffff" } : { rain: "#d3c8ea", snow: "#c2b6e0" });
  const light = $derived(lightAt(shown));
  const plants = $derived(plantHabits(habits));

  const random = seeded(21);
  const tenth = (value: number) => Math.round(value * 10) / 10;
  const scatter = <T,>(count: number, one: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => one(i));
  const stars = scatter(46, () => ({ x: tenth(random() * 1440), y: tenth(10 + random() * 210), r: tenth(0.6 + random() * 1.2), delay: tenth(random() * 5) }));

  /** A cloud of blossom: where, how big, and which luck shapes it. */
  type Cloud = readonly [x: number, y: number, width: number, height: number];
  const shaded = (clouds: readonly Cloud[], seed: number) => ({
    shade: clouds.map(([x, y, w, h], i) => puff(x + 2, y + h * 0.12, w, h, seed + i)).join(""),
    body: clouds.map(([x, y, w, h], i) => puff(x, y - h * 0.03, w * 0.95, h * 0.86, seed + i + 40)).join(""),
    light: clouds.map(([x, y, w, h], i) => puff(x - w * 0.12, y - h * 0.2, w * 0.58, h * 0.42, seed + i + 80)).join(""),
  });

  const FAR_TREES = shaded([[20, 300, 76, 50], [74, 306, 60, 40], [122, 304, 70, 46], [186, 312, 54, 36], [236, 314, 60, 36], [1220, 292, 80, 56], [1282, 300, 66, 46], [1350, 288, 90, 66], [1420, 294, 80, 56]], 3);
  const NEAR_TREE = shaded([[96, 270, 96, 62], [168, 262, 104, 68], [226, 284, 78, 48], [48, 292, 74, 48], [136, 240, 84, 50]], 11);
  const NEAR_FLOWERS = strewn(16, 136, 264, 190, 60, 5.4, 9);
  const PAGODA_TREES = shaded([[968, 300, 62, 46], [1010, 308, 54, 38], [1164, 300, 66, 48]], 27);
  const BRANCH_BACK = shaded([[1190, 26, 130, 66], [1300, 74, 150, 86], [1408, 130, 130, 96], [1096, 8, 96, 44]], 51);
  const BRANCH = shaded([[1240, 58, 120, 72], [1344, 34, 170, 92], [1420, 76, 130, 100], [1160, 78, 86, 50], [1326, 146, 94, 58], [1410, 196, 84, 62], [1262, 122, 66, 42], [1128, 34, 70, 38]], 63);
  const BRANCH_FLOWERS = strewn(34, 1330, 74, 250, 150, 8.5, 5) + strewn(10, 1170, 60, 110, 60, 7.5, 6) + strewn(8, 1400, 180, 70, 60, 8, 7);
  const LOOSE = [[1092, 58], [1118, 98], [1212, 146], [1290, 182], [1368, 226], [1062, 30]].map(([x, y], i) => cherry(x!, y!, 7.5, i)).join("");

  const TIERS = scatter(5, (i) => ({ y: -i * 29, w: 104 - i * 13 }));
  const eaves = (w: number) => `M${-w / 2} -5Q${-w * 0.36} -5 ${-w * 0.23} -16H${w * 0.23}Q${w * 0.36} -5 ${w / 2} -5L${w / 2 - 4} 1Q0 -3 ${-w / 2 + 4} 1Z`;

  /** The bridge is one arc; everything on it is measured along it. */
  const BRIDGE = { from: 474, to: 846, foot: 384, rise: 74 };
  const onBridge = (share: number) => ({ x: tenth(BRIDGE.from + (BRIDGE.to - BRIDGE.from) * share), y: tenth(BRIDGE.foot - 4 * BRIDGE.rise * share * (1 - share)) });
  const arc = (up: number, from = 0, to = 1) => {
    const [a, b] = [onBridge(from), onBridge(to)];
    const middle = onBridge((from + to) / 2);
    return `M${a.x} ${a.y - up}Q${2 * middle.x - (a.x + b.x) / 2} ${tenth(2 * middle.y - (a.y + b.y) / 2 - up)} ${b.x} ${b.y - up}`;
  };
  const POSTS = scatter(9, (i) => onBridge(0.04 + i * 0.115));
  const PIERS = [0.27, 0.5, 0.73].map(onBridge);

  const LID = [
    { d: bars(150, [-80, 150, 470], [540, 150, 262], [1120, 150, 400], [-80, 176, 330], [600, 176, 138], [1190, 176, 160]), seconds: 92, share: 30 },
    { d: bars(84, [-80, 84, 690], [770, 84, 440], [-80, 110, 450], [850, 110, 250]), seconds: 118, share: 46 },
    { d: bars(30, [180, 30, 700], [1010, 30, 500], [330, 56, 270], [1100, 56, 220]), seconds: 76, share: 62 },
  ];
  const FOG = [
    { d: bars(0, [860, 232, 420], [960, 258, 470], [900, 284, 300]), seconds: 88 },
    { d: bars(0, [330, 282, 430], [250, 308, 620], [420, 334, 330]), seconds: 72 },
    { d: bars(0, [-40, 318, 250], [-70, 344, 400], [980, 340, 380], [1060, 366, 250]), seconds: 104 },
  ];
  const RINGS = [[512, 372], [596, 388, 0.8], [668, 430], [716, 360, 0.7], [782, 396, 0.9], [880, 428], [948, 362, 0.7], [1002, 404], [1106, 376, 0.8], [1142, 430], [548, 436], [838, 372, 0.7]] as const;

  const KOI = [
    { x: 700, y: 422, round: 58, seconds: 44, from: 0.05, size: 0.92, patches: "#f0743e" },
    { x: 930, y: 416, round: 74, seconds: 58, from: 0.62, size: 1.05, patches: "#e4533f" },
    { x: 560, y: 414, round: 40, seconds: 37, from: 0.4, size: 0.78, patches: "#33344a" },
    { x: 1060, y: 420, round: 52, seconds: 49, from: 0.2, size: 0.84, patches: "#ffe9c4", body: "#f3a64a" },
    { x: 800, y: 428, round: 46, seconds: 41, from: 0.8, size: 0.7, patches: "#fff3e4", body: "#ee6a4c" },
  ];
  const LILIES = [
    { x: 494, y: 418, r: 17 },
    { x: 526, y: 427, r: 12 },
    { x: 1112, y: 398, r: 14 },
    { x: 1146, y: 406, r: 19 },
    { x: 742, y: 414, r: 11 },
  ];
  /** Paper lanterns that people set on the water after dark. */
  const FLOATING = [
    { x: 604, y: 404, scale: 0.9, delay: 0 },
    { x: 752, y: 396, scale: 0.76, delay: 4 },
    { x: 846, y: 424, scale: 1.05, delay: 9 },
    { x: 736, y: 400, scale: 0.78, delay: 2 },
    { x: 688, y: 424, scale: 1.12, delay: 6 },
  ];
  const LANTERNS = [
    { x: 398, y: 398, scale: 1 },
    { x: 1218, y: 404, scale: 1.12 },
  ];
  const STONES = scatter(25, (i) => ({ x: tenth(-10 + i * 61 + random() * 22), w: tenth(22 + random() * 24), h: tenth(9 + random() * 8), tone: i % 3 }));
  const STONE_TONES = ["#b9b5bd", "#a5a3b0", "#cbc5c8"];
  const DRIFT = scatter(60, () => `M${tenth(random() * 1440)} ${tenth(456 + random() * 52)}q3 -2.6 6 0q-3 2.6 -6 0`).join("");
  const AFLOAT = scatter(26, () => `M${tenth(480 + random() * 720)} ${tenth(372 + random() * 62)}q3.4 -2 7 0q-3.4 2 -7 0`).join("");
  const FALLING = scatter(18, (i) => ({ x: tenth(640 + i * 46 + random() * 40), y: tenth(-20 + random() * 170), size: tenth(0.75 + random() * 0.6), seconds: tenth(10 + random() * 8), delay: tenth(random() * 18) }));

  /** Things that keep their colours by day get darker with the night. Mixed, because Safari has no filters inside a picture. */
  const dim = (color: string, share: number) => `color-mix(in srgb, ${color}, #17103a calc(var(--n) * ${share}%))`;
  const flowerWhite = "color-mix(in srgb, #ffffff, var(--c1) calc(var(--n) * 62%))";
  const lit = $derived(Math.max(0, Math.min(1, (look.night - 0.2) / 0.35)));
  /** People light their lamps under dark clouds, too. */
  const lamps = $derived(Math.max(lit, air.closed * (0.2 + now.rain * 0.65)));
</script>

{#snippet blossoms(trees: ReturnType<typeof shaded>)}
  <path d={trees.shade} fill="var(--c3)" />
  <path d={trees.body} fill="var(--c2)" />
  <path d={trees.light} fill="var(--c1)" />
{/snippet}

{#snippet pine(x: number, y: number, scale: number)}
  <g transform="translate({x} {y}) scale({scale})" fill="var(--pine)">
    <path d="M-2.4 0V-30H2.4V0Z" fill={dim("#6d4a48", 50)} />
    <path d="M-26 -18Q-14 -30 0 -28T26 -18Q14 -12 0 -14T-26 -18ZM-21 -33Q-10 -44 0 -42T21 -33Q10 -27 0 -29T-21 -33ZM-14 -47Q-6 -58 0 -58T14 -47Q6 -42 0 -43T-14 -47Z" />
  </g>
{/snippet}

{#snippet stoneLantern(x: number, y: number, scale: number)}
  <g transform="translate({x} {y}) scale({scale})">
    <circle cy="-46" r="54" fill="url(#{id}-lamp)" opacity={lamps * 0.85} />
    <path d="M-15 0H15L12 -7H-12Z" fill={dim("#9d99a6", 45)} />
    <path d="M-5 -7H5L4 -32H-4Z" fill={dim("#b4b0ba", 45)} />
    <path d="M-13 -32H13L10 -38H-10Z" fill={dim("#9d99a6", 45)} />
    <rect x="-9" y="-54" width="18" height="16" fill={dim("#b4b0ba", 45)} />
    <rect x="-5.5" y="-52" width="11" height="12" rx="2" fill={dim("#6c6878", 30)} />
    <rect x="-5.5" y="-52" width="11" height="12" rx="2" fill="#ffd98a" opacity={lamps} />
    <path d="M-20 -53Q-9 -56 -6 -65H6Q9 -56 20 -53L17 -49H-17Z" fill={dim("#8d8998", 45)} />
    <path d="M-3 -65Q-4 -71 0 -75Q4 -71 3 -65Z" fill={dim("#9d99a6", 45)} />
    <path d="M-20 -53Q-9 -56 -6 -65H0Q-4 -55 -14 -51Z" fill="#fff" opacity=".18" />
    {#if now.snow > 0}<path d="M-20 -52Q-9 -57 -6 -66Q0 -69 6 -66Q9 -57 20 -52Q12 -54 7 -52T-6 -52T-20 -52Z" fill={snow} opacity={now.snow} />{/if}
  </g>
{/snippet}

{#snippet habitTree({ habit, x, y, scale, isOpen, growth, delay }: Plant, pot: number)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-32" y="-116" width="64" height="121" fill="transparent" />
      <Bonsai form={habit.flower} color={habit.c} bloom={isOpen} {growth} {delay} {pot} />
    </g>
  </g>
{/snippet}

<div class="lake" style={lookStyle(look)}>
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-sky" x2="0" y2="1">
        <stop stop-color="var(--s1)" />
        <stop offset=".46" stop-color="var(--s2)" />
        <stop offset=".67" stop-color="var(--s3)" />
      </linearGradient>
      <linearGradient id="{id}-haze" x2="0" y2="1">
        <stop stop-color="var(--s3)" stop-opacity="0" />
        <stop offset="1" stop-color="var(--s3)" stop-opacity=".95" />
      </linearGradient>
      <linearGradient id="{id}-water" x2="0" y2="1">
        <stop stop-color="var(--w1)" />
        <stop offset="1" stop-color="var(--w2)" />
      </linearGradient>
      <radialGradient id="{id}-glow">
        <stop stop-color="#fff2d2" stop-opacity=".85" />
        <stop offset="1" stop-color="#fff2d2" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-lamp">
        <stop stop-color="#ffcf7e" stop-opacity=".7" />
        <stop offset="1" stop-color="#ffb866" stop-opacity="0" />
      </radialGradient>
    </defs>

    <!-- Sky -->
    <rect width="1440" height="510" fill="url(#{id}-sky)" />
    {#if look.night > 0.55}
      <g opacity={(look.night - 0.55) * 2 * air.open}>
        {#each stars as { x, y, r, delay }, i (i)}
          <circle class="tw" cx={x} cy={y} {r} fill="#fff" style:animation-delay="{-delay}s" />
        {/each}
      </g>
    {/if}
    <g transform="translate({light.x.toFixed(1)} {light.y.toFixed(1)})" opacity={air.open ** 2}>
      <circle r="150" fill="url(#{id}-glow)" />
      <circle r="38" fill={light.isDay ? "#fff0c9" : "#fff6e4"} />
      {#if light.isDay}
        <circle r="38" fill="#ff7d5e" opacity={Math.max(0, Math.min(1, (shown - 15) / 3.4))} />
      {:else}
        <path d="M-14 -20a7 6 0 1 1 1 .2M8 6a10 8 0 1 1 1 .2M12 -18a4 4 0 1 1 1 .2" fill="#eadcd4" />
      {/if}
    </g>

    <!-- Fuji and the hills in the haze -->
    <path d="M430 344Q668 300 778 158L806 121Q813 126 822 122T840 123T856 121L884 158Q994 300 1232 344Z" fill="var(--fuji)" />
    <path d="M778 158L806 121Q813 126 822 122T840 123T856 121L884 158Q893 170 903 182L886 176L878 192L862 172L846 198L830 174L812 196L800 176L782 188L772 172L758 183Q769 170 778 158Z" fill="var(--snow)" />
    <path d="M856 121L884 158Q994 300 1232 344H960Q900 250 858 186L862 172L846 160Q852 140 856 121Z" fill="#2d2f7a" opacity=".07" />
    <g fill="var(--mist)" opacity={0.72 * (1 - air.closed)}>
      <g class="cloud" style:animation-duration="70s"><path d="M872 214h150a9 9 0 0 1 0 18h-34a7 7 0 0 0 0 14h-142a8 8 0 0 1 0 -16h26a8 8 0 0 0 0 -16Z" /></g>
      <g class="cloud" style:animation-duration="58s"><path d="M590 246h132a8 8 0 0 1 0 16h-22a6 6 0 0 0 0 12h-150a7 7 0 0 1 0 -14h40a7 7 0 0 0 0 -14Z" /></g>
      <g class="cloud" style:animation-duration="82s"><path d="M1010 96h84a7 7 0 0 1 0 14h30a7 7 0 0 1 0 14h-120a7 7 0 0 1 0 -14h6a7 7 0 0 0 0 -14Z" opacity=".8" /></g>
    </g>
    {#if air.closed > 0}
      <!-- The mountain has its head in them. -->
      <g opacity={air.closed} transform="translate(0 {(air.closed - 1) * 60})">
        {#each LID as { d, seconds, share } (seconds)}<path class="cloud" {d} fill="color-mix(in srgb, var(--s1), var(--mist) {share * (1 - now.rain * 0.45)}%)" style:animation-duration="{seconds}s" />{/each}
      </g>
    {/if}
    <Bolt thunder={now.thunder} d="M652 190L622 240H644L614 312L676 226H654L682 190Z" />
    <rect y="226" width="1440" height="112" fill="url(#{id}-haze)" />
    <path d="M-10 330Q90 296 220 312T470 322T700 326T930 318T1180 306T1450 300V350H-10Z" fill="var(--hill)" />

    <!-- The far bank: cherry trees, pines and the pagoda -->
    {@render blossoms(FAR_TREES)}
    <path d="M880 344Q980 312 1100 312T1450 322V352H880Z" fill="var(--g1)" />
    {@render pine(1046, 318, 0.9)}
    {@render pine(1142, 316, 1.08)}
    {@render pine(1192, 322, 0.8)}
    <g transform="translate(1092 314)">
      <circle cy="-70" r="96" fill="url(#{id}-lamp)" opacity={lamps * 0.6} />
      <path d="M-40 4H40L36 -3H-36Z" fill={dim("#cfc7c6", 45)} />
      <path d="M-1.6 -150L0 -186L1.6 -150Z" fill={dim("#8a6a4e", 40)} />
      <path d="M-5 -164H5M-4 -169H4M-3 -174H3" stroke={dim("#c79a55", 40)} stroke-width="2" stroke-linecap="round" />
      {#each TIERS as { y, w } (y)}
        <g transform="translate(0 {y})">
          <rect x={-w * 0.27} y="-17" width={w * 0.54} height="16" fill={dim("#fff0e2", 50)} />
          <path d="M{-w * 0.27} -17V-1M{-w * 0.09} -17V-1M{w * 0.09} -17V-1M{w * 0.27} -17V-1" stroke={dim("#cf4f45", 45)} stroke-width="3" />
          <path d="M{-w * 0.2} -14h{w * 0.06}v9h{-w * 0.06}ZM{-w * 0.045} -14h{w * 0.09}v12h{-w * 0.09}ZM{w * 0.14} -14h{w * 0.06}v9h{-w * 0.06}Z" fill={dim("#a8796a", 40)} />
          <path d="M{-w * 0.2} -14h{w * 0.06}v9h{-w * 0.06}ZM{-w * 0.045} -14h{w * 0.09}v12h{-w * 0.09}ZM{w * 0.14} -14h{w * 0.06}v9h{-w * 0.06}Z" fill="#ffd88c" opacity={lamps} />
          <path d={eaves(w)} transform="translate(0 -14)" fill={dim("#5d5f86", 45)} />
          <path d="M{-w / 2} -19Q{-w * 0.36} -19 {-w * 0.23} -30H0Q{-w * 0.3} -24 {-w / 2 + 4} -14Z" fill="#fff" opacity=".12" />
          {#if now.snow > 0}<path d="M{-w / 2} -19Q{-w * 0.36} -20 {-w * 0.23} -32H{w * 0.23}Q{w * 0.36} -20 {w / 2} -19L{w / 2 - 3} -16Q{w * 0.34} -17 {w * 0.21} -25H{-w * 0.21}Q{-w * 0.34} -17 {3 - w / 2} -16Z" fill={snow} opacity={now.snow} />{/if}
        </g>
      {/each}
    </g>
    {@render blossoms(PAGODA_TREES)}

    <!-- The pond -->
    <rect y="340" width="1440" height="120" fill="url(#{id}-water)" />
    <g opacity={0.14 + 0.18 * air.open}>
      <path d="M760 344Q812 372 831 404Q852 372 902 344Z" fill="var(--snow)" />
      <path d={arc(-14, 0.07, 0.93)} transform="translate(0 766) scale(1 -1)" stroke="#ff8d80" stroke-width="10" fill="none" />
      <path d="M1062 350h60M1070 357h44M1066 364h52M1076 371h32M1072 378h40M1082 385h20" stroke="#ff9d90" stroke-width="3.6" stroke-linecap="round" />
    </g>
    <g class="flow" stroke="#fff" stroke-linecap="round" stroke-width="2">
      <path d="M520 356h44M620 366h30M706 352h48M836 364h58M930 350h38M1000 368h52M1130 356h40M1240 366h54M600 436h36M760 440h60M964 436h44M1090 432h50" />
    </g>
    {#each KOI as koi (koi.x)}<Koi {...koi} />{/each}
    <path d={AFLOAT} fill="var(--c2)" />
    <Rings at={RINGS} rain={now.rain} />
    {#each LILIES as { x, y, r } (x)}
      <path transform="translate({x} {y}) scale(1 .42)" d="M0 0L{r} {-r * 0.3}A{r} {r} 0 1 1 {r * 0.7} {-r * 0.72}Z" fill={dim("#7fb58c", 50)} />
    {/each}
    <g transform="translate(520 422)" fill={dim("#fff3f5", 30)}>
      <path d="M0 2Q-9 -1 -9 -7Q-4 -7 0 2ZM0 2Q9 -1 9 -7Q4 -7 0 2ZM0 2Q-5 -5 0 -12Q5 -5 0 2Z" />
      <path d="M0 2Q-3 -2 0 -7Q3 -2 0 2Z" fill="#f7a6bf" />
    </g>

    <!-- The left bank with its old cherry -->
    <path d="M-10 336Q180 326 330 346Q470 366 486 386Q480 402 392 412T-10 440Z" fill="var(--g1)" />
    <path d="M486 386Q480 402 392 412T-10 440V446Q240 432 396 420Q496 408 486 386Z" fill={dim("#8d8a92", 45)} opacity=".6" />
    <path d="M20 380Q80 366 150 370T262 384Q200 394 130 391T20 380Z" fill="var(--c2)" opacity=".8" />
    <path d="M118 380Q128 372 130 340L142 340Q142 372 156 380Q136 384 118 380Z" fill={dim("#6d4a48", 45)} />
    <path d="M134 352Q140 326 128 304Q114 288 92 278M130 326Q150 296 176 276M127 306Q132 280 140 254" stroke={dim("#6d4a48", 45)} stroke-width="11" stroke-linecap="round" fill="none" />
    {@render blossoms(NEAR_TREE)}
    <path d={NEAR_FLOWERS} fill={flowerWhite} opacity=".85" />
    <path d="M250 372a25 21 0 0 1 50 0ZM288 378a31 25 0 0 1 62 0Z" fill="var(--g3)" />
    <path d="M256 366a20 16 0 0 1 24 -14M296 370a25 19 0 0 1 28 -16" stroke="#fff" stroke-width="3" stroke-linecap="round" fill="none" opacity=".18" />
    {@render stoneLantern(LANTERNS[0]!.x, LANTERNS[0]!.y, LANTERNS[0]!.scale)}

    <!-- The right bank -->
    <path d="M1450 332Q1300 342 1180 366Q1100 384 1160 398Q1260 416 1450 424Z" fill="var(--g1)" />
    <path d="M1160 398Q1260 416 1450 424V431Q1250 424 1152 406Q1112 396 1122 386Q1130 392 1160 398Z" fill={dim("#8d8a92", 45)} opacity=".6" />
    <path d="M1290 384a34 27 0 0 1 68 0ZM1342 390a27 21 0 0 1 54 0Z" fill="var(--g3)" />
    <path d="M1298 376a26 19 0 0 1 32 -16" stroke="#fff" stroke-width="3" stroke-linecap="round" fill="none" opacity=".18" />
    {@render stoneLantern(LANTERNS[1]!.x, LANTERNS[1]!.y, LANTERNS[1]!.scale)}

    <!-- The bridge -->
    {#each PIERS as { x, y } (x)}
      <path d="M{x - 9} {y}V{y > 325 ? 398 : 402}M{x + 9} {y}V{y > 325 ? 396 : 400}M{x - 12} {y + 26}h24" stroke={dim("#a93636", 48)} stroke-width="5" stroke-linecap="round" />
    {/each}
    <path d={arc(-7)} stroke={dim("#9e3034", 48)} stroke-width="10" fill="none" stroke-linecap="round" />
    <path d={arc(1)} stroke={dim("#e0574a", 48)} stroke-width="9" fill="none" stroke-linecap="round" />
    <path d={arc(4)} stroke="#fff" stroke-width="2" fill="none" opacity=".28" />
    <path d={arc(17, 0.03, 0.97)} stroke={dim("#d24a42", 48)} stroke-width="3.4" fill="none" />
    <path d={arc(29, 0.02, 0.98)} stroke={dim("#e0574a", 48)} stroke-width="5" fill="none" stroke-linecap="round" />
    {#each POSTS as { x, y }, i (x)}
      <path d="M{x} {y - 2}V{y - 36}" stroke={dim("#c33f3b", 48)} stroke-width="5.6" />
      <path d="M{x - 4} {y - 35}h8v-3q1 -5 -4 -9q-5 4 -4 9Z" fill={dim(i % 4 ? "#c33f3b" : "#4a4560", 45)} />
    {/each}

    {#if now.snow > 0}<path d="{arc(32, 0.02, 0.98)}{arc(5)}" stroke={snow} stroke-width="3.6" fill="none" stroke-linecap="round" opacity={now.snow} />{/if}

    <!-- The islet the bridge leads to, with its old pine -->
    <path d="M800 398Q806 382 838 377Q880 368 922 380Q960 388 964 398Q900 410 800 398Z" fill="var(--g2)" />
    <path d="M800 398Q812 388 826 391T856 394Q872 385 890 393T926 395Q940 388 964 398Q956 407 880 408T800 398Z" fill={dim("#a5a3b0", 48)} />
    <path d="M900 384Q892 362 910 350Q926 340 916 322M908 352Q890 346 878 338M916 340Q934 336 942 330" stroke={dim("#6d4a48", 45)} stroke-width="5" stroke-linecap="round" fill="none" />
    <path d="M856 340Q860 328 876 330Q890 328 896 340Q876 346 856 340ZM890 322Q896 306 914 308Q934 306 938 322Q914 330 890 322ZM926 334Q932 322 946 324Q962 324 964 334Q944 340 926 334Z" fill="var(--pine)" />
    <path d="M862 335Q868 330 880 332M897 316Q904 310 918 311M932 330Q938 326 948 327" stroke="#fff" stroke-width="3" stroke-linecap="round" fill="none" opacity=".2" />

    <!-- A crane at the lily pads -->
    <g transform="translate(1068 410)">
      <path d="M-3 -34L-5 0M5 -34L8 -18L3 0" stroke={dim("#3c3a4a", 30)} stroke-width="2" fill="none" stroke-linecap="round" />
      <ellipse cx="1" cy="1" rx="16" ry="3" fill="#fff" opacity=".35" />
      <path d="M-22 -34Q-32 -28 -33 -18Q-22 -22 -14 -30Z" fill={dim("#3c3a4a", 25)} />
      <path d="M-24 -36Q-10 -52 8 -46Q18 -42 14 -36Q4 -28 -10 -30Q-20 -31 -24 -36Z" fill={dim("#ffffff", 28)} />
      <path d="M-22 -36Q-8 -40 4 -36Q-6 -30 -14 -31Z" fill={dim("#dfe3ee", 28)} />
      <g class="nod">
        <path d="M10 -40Q20 -50 14 -62Q10 -72 18 -76" stroke={dim("#ffffff", 28)} stroke-width="5" fill="none" stroke-linecap="round" />
        <path d="M15 -56Q10 -70 17 -76" stroke={dim("#3c3a4a", 25)} stroke-width="3" fill="none" stroke-linecap="round" />
        <circle cx="19" cy="-76" r="4.6" fill={dim("#ffffff", 28)} />
        <path d="M23 -77L36 -73L22 -73.5Z" fill={dim("#8f8a70", 30)} />
        <path d="M15 -79Q19 -83.500 23 -79Q19 -77.500 15 -79Z" fill="#e0453f" />
      </g>
    </g>

    {#if lit > 0}
      <!-- Paper does not go on the water in rain. -->
      <g opacity={lit * Math.max(0, 1 - (now.rain + now.snow) * 3)}>
        {#each FLOATING as { x, y, scale, delay } (x)}
          <g transform="translate({x} {y}) scale({scale})">
            <g class="afloat" style:animation-delay="{-delay}s">
              <ellipse cy="4" rx="38" ry="10" fill="url(#{id}-lamp)" />
              <circle cy="-8" r="32" fill="url(#{id}-lamp)" />
              <path d="M-11 0H11L9 4H-9Z" fill="#7a4a46" />
              <path d="M-9 0L-8 -18H8L9 0Z" fill="#ffd993" />
              <path d="M-4 0L-3.500 -18M4 0L3.500 -18" stroke="#f2a35d" stroke-width="1.4" />
              <path d="M-3 -3Q0 -14 3 -3Z" fill="#fff6d8" />
            </g>
          </g>
        {/each}
      </g>
    {/if}

    {#if now.fog > 0.05}
      <g fill="var(--mist)" opacity={now.fog * 0.74}>{#each FOG as { d, seconds } (seconds)}<path class="cloud" {d} style:animation-duration="{seconds}s" />{/each}</g>
    {/if}

    <!-- The bank where the habits stand -->
    <path d="M-10 438Q160 424 360 434T760 446T1130 440T1450 426V520H-10Z" fill="var(--g2)" />
    <g transform="translate(0 432)">
      {#each STONES as { x, w, h, tone }, i (i)}
        <path transform="translate({x} {8 + Math.sin(x / 230) * 5})" d="M0 {h * 0.6}Q{w * 0.08} {-h * 0.5} {w * 0.5} {-h * 0.45}T{w} {h * 0.6}Z" fill={dim(STONE_TONES[tone]!, 50)} />
      {/each}
    </g>
    {#each plants as plant, i (plant.habit.id)}{#if plant.isBack}{@render habitTree(plant, i)}{/if}{/each}
    <path d="M-10 470Q240 452 560 466T1120 474Q1300 470 1450 458V520H-10Z" fill="var(--g3)" />
    <path d={DRIFT} fill="var(--c1)" opacity=".85" />
    {#each plants as plant, i (plant.habit.id)}{#if !plant.isBack}{@render habitTree(plant, i)}{/if}{/each}

    <!-- The branches over the picture -->
    <g class="bough">
      {@render blossoms(BRANCH_BACK)}
      <path d="M1450 128Q1380 104 1330 70T1204 44Q1150 40 1090 34M1330 70Q1300 110 1256 122M1450 150Q1420 170 1400 206M1386 104Q1360 124 1334 150M1240 50Q1200 66 1158 82" stroke={dim("#5f403f", 45)} stroke-width="8" stroke-linecap="round" fill="none" />
      {@render blossoms(BRANCH)}
      <path d={BRANCH_FLOWERS} fill={flowerWhite} opacity=".92" />
      <path d={LOOSE} fill="var(--c1)" />
    </g>
    <!-- Petals; in snow it is the flakes that fall. -->
    <g opacity={1 - now.snow}>
      {#each FALLING as { x, y, size, seconds, delay }, i (i)}
        <g transform="translate({x} {y}) scale({size})">
          <path class="passing" style:animation-duration="{seconds}s" style:animation-delay="{-delay}s" d="M0 0Q5 -9 12 -5L11 -2L14 0Q8 7 0 0Z" fill={i % 3 ? "var(--c2)" : "var(--c1)"} />
        </g>
      {/each}
    </g>

    {#if look.night > 0}<rect width="1440" height="510" fill="#17103a" opacity={look.night * 0.12} pointer-events="none" />{/if}
  </svg>
  <Falling weather={now} night={look.night} {...fall} />
  {@render children?.(shown)}
</div>

<style>
  .nod {
    transform-origin: 8px -40px;
    animation: nod 11s ease-in-out infinite;
  }
  .afloat {
    animation: afloat 13s ease-in-out infinite alternate;
  }
  .bough {
    transform-origin: 1440px 120px;
    animation: bough 9s ease-in-out infinite alternate;
  }
  .passing {
    animation: petal 14s linear infinite;
    pointer-events: none;
  }
  :global([data-resting]) :is(.nod, .afloat, .bough, .passing) {
    animation-play-state: paused;
  }
  @keyframes nod {
    0%,
    52% {
      transform: none;
    }
    62%,
    74% {
      transform: rotate(72deg) translate(-4px, 4px);
    }
    86%,
    100% {
      transform: none;
    }
  }
  @keyframes afloat {
    from {
      transform: translate(-16px, 0) rotate(-1.5deg);
    }
    to {
      transform: translate(18px, 2px) rotate(1.5deg);
    }
  }
  @keyframes bough {
    from {
      transform: rotate(-0.5deg);
    }
    to {
      transform: rotate(0.7deg);
    }
  }
  @keyframes petal {
    0% {
      opacity: 0;
      transform: translate(30px, -10px) rotate(0);
    }
    10% {
      opacity: 1;
    }
    35% {
      transform: translate(-30px, 110px) rotate(150deg);
    }
    65% {
      transform: translate(-50px, 230px) rotate(230deg);
    }
    88% {
      opacity: 1;
    }
    100% {
      opacity: 0;
      transform: translate(-130px, 390px) rotate(420deg);
    }
  }
</style>
