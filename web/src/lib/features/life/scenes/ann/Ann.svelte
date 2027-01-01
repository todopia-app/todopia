<script module lang="ts">
  import Mini from "./Mini.svelte";

  export { Mini };
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { clamp, seeded } from '../../../../life/domain/misc';
  import { useAir } from '../../art/air.svelte';
  import Bolt from '../../art/Bolt.svelte';
  import { mix } from '../../art/colour';
  import { lookAt, lookStyle, useDay } from '../../art/day.svelte';
  import Falling from '../../art/Falling.svelte';
  import { plantHabits, type Plant } from '../../art/lake/plants';
  import { pauseOffScreen } from '../../art/pause';
  import { FAIR, inkUnder, under } from '../../art/weather';
  import type { SceneProps } from '../../look.svelte';
  import Bunny from './Bunny.svelte';
  import Candy from './Candy.svelte';
  import Castle from './Castle.svelte';
  import { HOURS, MILK, wordsAt } from './hours';
  import { bank, curls, HEART, sparkle, star } from './puffs';

  /** A dream of pink clouds with a castle and a candy lighthouse. Every habit is a sweet on a stick; done, it pops open. */
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const CLOUD = ['c1', 'c2', 'c3', 'c4'] as const;
  const look = $derived.by(() => {
    const clear = lookAt(HOURS, shown);
    const colours = under(clear.colours, { ...now, cover: now.cover * 0.35, fog: now.fog * 0.6 }, CLOUD, clear.night);
    // A dull day is lilac here, never grey, and snow at night is violet.
    for (const part of ['s1', 's2', 's3', 'shade'] as const) colours[part] = mix(colours[part], '#b9a5d8', air.closed * 0.36 * (1 - clear.night));
    for (const part of CLOUD) colours[part] = mix(colours[part], '#7357ad', now.snow * clear.night * 0.5);
    return { ...clear, colours: { ...colours, ink: inkUnder(wordsAt(shown), colours.s1, now, MILK) } };
  });
  const dark = $derived(clamp((look.night - 0.42) * 2, 0, 1));
  /** Lamps and windows also under dark clouds; the lighthouse turns its beam in fog. */
  const lamps = $derived(Math.max(dark, air.closed * 0.8));
  /** The sleeper's cloud sinks a little and an umbrella opens. */
  const wet = $derived(Math.min(1, now.rain * 3 + now.snow));
  /** In a drizzle the rainbow comes back. */
  const rainbow = $derived(Math.max(air.open ** 2 * 0.85, 0.7 * clamp(now.rain * 3, 0, 1) * clamp((0.7 - now.rain) * 4, 0, 1)));
  const closer = $derived(habits.length > 13 ? 1.4 : 1);
  const sweets = $derived(plantHabits(habits).map((plant) => ({ ...plant, y: plant.isBack ? 450 : 497, scale: plant.scale * 0.97 * Math.min(closer, Math.max(1, habits.length / 13)) })));

  const SUNSET = 19.7;
  const isDay = $derived(shown < SUNSET);
  const light = $derived.by(() => {
    const way = isDay ? (shown - 4.6) / 15.3 : (shown - SUNSET) / 5.4;
    return isDay ? { x: 640 + way * 500, y: 318 - Math.sin(Math.PI * way) * 226 } : { x: 1052 + way * 20, y: 200 - Math.sin((Math.PI / 2) * way) * 104 };
  });

  const far = (x: number) => 352 - 26 * Math.sin(x / 210) - 18 * Math.sin(x / 90 + 1);
  /** It rises in front of the castle and of the lighthouse. */
  const middle = (x: number) => 404 - 14 * Math.exp(-(((x - 790) / 150) ** 2)) - 10 * Math.exp(-(((x - 1310) / 90) ** 2)) - 16 * Math.sin(x / 190 + 2.2) - (x < 330 ? (330 - x) * 0.12 : 0) - (x > 1130 ? (x - 1130) * 0.13 : 0);
  const back = (x: number) => 438 - 8 * Math.sin(x / 150);
  const front = (x: number) => 478 - 7 * Math.sin(x / 170 + 1.2);
  const BANKS = { far: bank(far, 4, 30, 62), middle: bank(middle, 12, 24, 50), back: bank(back, 31, 22, 42), front: bank(front, 8, 20, 38) };
  const CURLS = { far: curls(far, 3, 13, 14), middle: curls(middle, 6, 16, 14), back: curls(back, 9, 19, 12), front: curls(front, 14, 20, 10) };

  /** Candyfloss that hangs from the top: banks upside down. */
  const LIDS = [
    { path: bank((x) => 438 + 8 * Math.sin(x / 130), 41, 34, 70), curls: curls((x) => 438 + 8 * Math.sin(x / 130), 5, 12, 12), fill: 'c1', line: 'c3', seconds: 86 },
    { path: bank((x) => 480 + 8 * Math.sin(x / 170 + 2), 19, 30, 58), curls: curls((x) => 480 + 8 * Math.sin(x / 170 + 2), 8, 14, 10), fill: 'c2', line: 'c4', seconds: 67 },
    { path: bank((x) => 516 + 6 * Math.sin(x / 150 + 4), 27, 24, 46), curls: '', fill: 'c3', line: 'c4', seconds: 99 }
  ] as const;
  const RAINBOW = ['#ff9fc6', '#ffc69e', '#fff0a6', '#b6eccd', '#a9dcf6', '#cdb7f4'];
  const CLOUDS = [
    { x: 1196, y: 196, scale: 0.7, seconds: 58 },
    { x: 846, y: 62, scale: 0.66, seconds: 74 },
    { x: 330, y: 300, scale: 0.62, seconds: 80 }
  ];
  const random = seeded(23);
  const between = (from: number, to: number) => Math.round((from + random() * (to - from)) * 10) / 10;
  const stars = Array.from({ length: 58 }, () => ({ x: between(10, 1430), y: between(12, 300), r: between(0.8, 2.3), delay: between(0, 5) }));
  const glints = Array.from({ length: 20 }, (_, i) => ({ x: i % 2 ? between(780, 1420) : between(40, 1400), y: i % 2 ? between(30, 300) : between(262, 420), size: between(4, 10), delay: between(0, 4) }));
  /** Stars that hang from the sky at night; `short` ones would cross the greeting on a phone. */
  const STRINGS = [
    { x: 812, long: 84, heart: false },
    { x: 872, long: 132, heart: true },
    { x: 936, long: 62, heart: false },
    { x: 1002, long: 108, heart: false },
    { x: 1142, long: 74, heart: true },
    { x: 1204, long: 128, heart: false },
    { x: 1356, long: 96, heart: false },
    { x: 1410, long: 146, heart: true }
  ];
  const TREES = [
    { x: 70, y: 386, scale: 1, color: '#ff9fd4' },
    { x: 138, y: 396, scale: 0.74, color: '#cdb0f5' },
    { x: 212, y: 398, scale: 0.9, color: '#ffc0dc' }
  ];

  const tint = (color: string, share = 42) => `color-mix(in srgb, ${color}, #4a2f8c calc(var(--n) * ${share}%))`;
</script>

{#snippet sweet({ habit, x, y, scale, isOpen, growth, delay }: Plant)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-34" y="-135" width="68" height="142" fill="transparent" />
      <Candy type={habit.flower} color={habit.c} open={isOpen} {growth} {delay} />
    </g>
  </g>
{/snippet}

{#snippet mist(path: string, rise: number, seconds: number)}
  {#if now.fog > 0.05}<g opacity={now.fog * 0.5} transform="matrix(1.1 0 0 1 -70 {-rise})"><path class="cloud fluff" d={path} style:animation-duration="{seconds}s" /></g>{/if}
{/snippet}

<div class="lake" style="{lookStyle(look)};--an-snow:{now.snow.toFixed(3)};--wet:{wet.toFixed(3)}">
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-sky" x2="0" y2="1"><stop stop-color="var(--s1)" /><stop offset=".42" stop-color="var(--s2)" /><stop offset=".76" stop-color="var(--s3)" /></linearGradient>
      <radialGradient id="{id}-glow"><stop stop-color="#fff4cf" stop-opacity=".95" /><stop offset="1" stop-color="#fff0d8" stop-opacity="0" /></radialGradient>
      <linearGradient id="{id}-far" x2="0" y2="1"><stop stop-color="var(--c2)" /><stop offset=".6" stop-color="var(--c1)" /></linearGradient>
      <linearGradient id="{id}-middle" x2="0" y2="1"><stop stop-color="var(--c3)" /><stop offset=".7" stop-color="var(--shade)" /></linearGradient>
      <linearGradient id="{id}-back" x2="0" y2="1"><stop stop-color="var(--c4)" /><stop offset=".9" stop-color="var(--shade)" /></linearGradient>
      <linearGradient id="{id}-front" x2="0" y2="1"><stop stop-color="var(--c4)" /><stop offset="1" stop-color="var(--shade)" /></linearGradient>
      <linearGradient id="{id}-beam"><stop stop-color="#fff3b8" stop-opacity="0" /><stop offset="1" stop-color="#fff3b8" stop-opacity=".7" /></linearGradient>
      <linearGradient id="{id}-beam-right"><stop stop-color="#fff3b8" stop-opacity=".7" /><stop offset="1" stop-color="#fff3b8" stop-opacity="0" /></linearGradient>
      <clipPath id="{id}-tower"><path d="M-27 0L-19 -170H19L27 0Z" /></clipPath>
    </defs>

    <rect width="1440" height="510" fill="url(#{id}-sky)" />
    {#if dark > 0}
      <g opacity={dark * air.open} fill="#fff">{#each stars as { x, y, r, delay }, i (i)}<circle class="tw" style:animation-delay="{-delay}s" cx={x} cy={y} {r} />{/each}</g>
    {/if}
    <g class="dawdle" opacity={rainbow * (1 - dark)} fill="none" stroke-width="13">
      {#each RAINBOW as color, i (color)}<path d="M{772 + i * 12.500} 400A{246 - i * 12.500} {246 - i * 12.500} 0 0 1 {1264 - i * 12.500} 400" stroke={color} />{/each}
    </g>

    <!-- The sun and the moon doze -->
    <g transform="translate({light.x} {light.y})" opacity={air.open}>
      <circle r="130" fill="url(#{id}-glow)" opacity={isDay ? 0.9 : 0.5} />
      {#if isDay}
        <g class="rays" fill="none" stroke="#ffe08a" stroke-width="6" stroke-linecap="round">{#each { length: 12 }, i (i)}<path transform="rotate({i * 30})" d="M0 -47V-{i % 2 ? 55 : 60}" />{/each}</g>
        <circle r="38" fill="#ffd978" /><circle cx="-8" cy="-9" r="25" fill="#ffe9a6" opacity=".6" />
        <path d="M-18 -2q6 7 12 0M6 -2q6 7 12 0M-17 1l-3 3M-12 3v4M17 1l3 3M12 3v4M-4 10q4 4 8 0" fill="none" stroke="#8a4a5e" stroke-width="2.200" stroke-linecap="round" />
        <ellipse cx="-21" cy="9" rx="6" ry="3.600" fill="#ff93b8" opacity=".75" /><ellipse cx="21" cy="9" rx="6" ry="3.600" fill="#ff93b8" opacity=".75" />
      {:else}
        <path d="M12 -41A43 43 0 1 0 41 13A35 35 0 1 1 12 -41Z" fill="#fff0c2" />
        <path d="M-27 -2q5 6 10 1M-26 1l-3 3M-21 3v4M-20 17q4 3 7 1" fill="none" stroke="#8a5a7e" stroke-width="2.200" stroke-linecap="round" /><ellipse cx="-28" cy="10" rx="5" ry="3.200" fill="#ff9cc0" opacity=".8" />
      {/if}
    </g>
    {#if dark > 0}
      <g opacity={dark * air.open}>
        {#each STRINGS as { x, long, heart }, i (x)}
          <g transform="translate({x} -4)" class={{ high: x < 1000 }}>
            <g class="sway" style:--d="{i * 0.17}s">
              <path d="M0 0V{long}" stroke="#f3cdf0" stroke-width="1.400" opacity=".7" />
              {#if heart}<g transform="translate(0 {long + 8}) scale(.62)"><path d={HEART} fill="#ff9ed8" /></g>{:else}<path transform="translate(0 {long + 11})" d={star(11)} fill="#ffe08a" stroke="#ffe08a" stroke-width="5" stroke-linejoin="round" />{/if}
              <path transform="translate(0 {long * 0.52})" d={sparkle(5)} fill="#fff" />
            </g>
          </g>
        {/each}
      </g>
    {/if}
    {#if air.closed > 0}
      <g opacity={air.closed} transform="translate(0 {(air.closed - 1) * 90})">
        {#each LIDS as { path, curls: pen, fill, line, seconds } (seconds)}
          <g transform="matrix(1.1 0 0 -1 -70 540)">
            <g class="cloud" style:animation-duration="{seconds}s">
              <path d={path} fill="color-mix(in srgb, var(--{fill}), var(--s1) 46%)" />
              <path d={pen} fill="none" stroke="color-mix(in srgb, var(--{line}), var(--s1) 40%)" stroke-width="3" stroke-linecap="round" />
            </g>
          </g>
        {/each}
      </g>
    {/if}
    <Bolt d="M1092 104L1058 168H1082L1052 232L1120 156H1094L1126 104Z" thunder={now.thunder} colour="#ffe98f" ink="#fff6cf" />
    {#each CLOUDS as { x, y, scale, seconds } (x)}
      <g transform="translate({x} {y}) scale({scale})">
        <g class="cloud" style:animation-duration="{seconds}s">
          <path d="M-62 20C-84 18 -84 -10 -58 -10C-58 -34 -26 -42 -14 -24C0 -46 40 -40 38 -12C64 -16 74 18 48 20Z" fill="var(--c4)" opacity=".94" /><path d="M-62 20C-84 18 -84 -2 -64 -8C-66 8 -40 12 20 9C44 8 58 4 62 0C64 10 60 19 48 20Z" fill="var(--c2)" opacity=".7" />
          <path d="M-34 -8q8 -10 17 -3M4 -14q9 -8 17 0" fill="none" stroke="var(--c1)" stroke-width="3" stroke-linecap="round" />
        </g>
      </g>
    {/each}
    <!-- A balloon -->
    <g transform="translate(1132 136)" class="fair" opacity={air.isWet ? 0 : 1}>
      <g class="float">
        <g transform="scale(2.100)"><path d={HEART} fill={tint('#ff86c6', 26)} /><path d="M0 17C-9 4 -8 -12 0 -11C8 -12 9 4 0 17Z" fill={tint('#ffd3ec', 26)} /><path d="M-16 -6Q-16 -14 -10 -15" stroke="#fff" stroke-width="2.600" stroke-linecap="round" fill="none" opacity=".8" /></g>
        <path d="M-8 30L-7 48M8 30L7 48" stroke={tint('#a2568e')} stroke-width="1.700" /><path d="M-10 47H10L8 61Q0 64 -8 61Z" fill={tint('#e2a26c')} /><path d="M-9 52H9M-3 48V62M3 48V62" stroke={tint('#b87642')} stroke-width="1.300" />
      </g>
    </g>

    <!-- Clouds like islands -->
    <path d={BANKS.far} fill="url(#{id}-far)" />
    <path d={CURLS.far} fill="none" stroke="var(--c3)" stroke-width="3" stroke-linecap="round" opacity=".7" />

    {@render mist(BANKS.far, 34, 73)}
    <g transform="translate(1310 382)">
      <g class="beam" opacity={Math.max(dark, now.fog * 0.9)}>
        <path d="M0 -191L-420 -258V-124Z" fill="url(#{id}-beam)" /><path d="M0 -191L420 -258V-124Z" fill="url(#{id}-beam-right)" />
      </g>
      <path d="M-27 0L-19 -170H19L27 0Z" fill={tint('#fffafd')} />
      <g clip-path="url(#{id}-tower)" fill={tint('#fb7fcd', 32)}>{#each [-6, -48, -90, -132, -174] as y (y)}<path d="M-32 {y}L32 {y - 22}V{y - 2}L-32 {y + 20}Z" />{/each}</g>
      <path d="M12 -170H19L27 0H14Z" fill="#7a2a8c" opacity=".12" />
      <path d="M-6 -62v-10q0 -7 6 -7t6 7v10Z" fill="#a85aa8" opacity=".55" /><path d="M-6 -62v-10q0 -7 6 -7t6 7v10Z" fill="#ffe08a" opacity={lamps} />
      <path d="M-28 -170H28V-178H-28Z" fill={tint('#b78ae6')} /><path d="M-24 -178v-10M-12 -178v-10M12 -178v-10M24 -178v-10M-26 -188H26" stroke={tint('#b78ae6')} stroke-width="2.600" stroke-linecap="round" />
      <path d="M-14 -178V-204H14V-178Z" fill={tint('#fff0c2', 20)} /><circle cy="-191" r="8" fill="#ffd76e" opacity={0.4 + 0.6 * lamps} /><circle cy="-191" r="54" fill="url(#{id}-glow)" opacity={lamps} />
      <path class="sugar" d="M-20 -203Q-14 -226 0 -232Q14 -226 20 -203Q0 -196 -20 -203Z" transform="translate(0 -5)" />
      <path d="M-20 -203Q-14 -226 0 -232Q14 -226 20 -203Q0 -196 -20 -203Z" fill={tint('#f55dc6', 32)} /><circle cy="-236" r="5" fill="#ffd76e" />
    </g>
    <g transform="translate(788 390)"><g class="castle"><Castle lit={lamps} /></g></g>
    {@render mist(BANKS.middle, 30, 57)}

    <path d={BANKS.middle} fill="url(#{id}-middle)" />
    <path d={CURLS.middle} fill="none" stroke="var(--c4)" stroke-width="3" stroke-linecap="round" opacity=".75" />
    {#each TREES as { x, y, scale, color } (x)}
      <g transform="translate({x} {y}) scale({scale})">
        <path d="M0 6V-58" stroke={tint('#fff6fb')} stroke-width="8" stroke-linecap="round" /><path d="M0 2V-58" stroke={tint('#ff9fd4')} stroke-width="8" stroke-dasharray="7 9" />
        <g class="sway" style:--d="{x / 300}s">
          <path d="M-40 -56C-54 -76 -40 -96 -26 -96C-24 -120 16 -126 24 -102C46 -102 54 -74 38 -58C24 -42 -24 -42 -40 -56Z" fill={tint(color, 34)} /><path d="M-30 -66q8 -9 17 -1M-6 -96q10 -9 20 0M8 -66q9 -8 18 0M-24 -86q5 -6 11 -2" fill="none" stroke="#fff" stroke-width="3.400" stroke-linecap="round" opacity=".62" />
        </g>
      </g>
    {/each}
    <!-- Somebody sleeps up there -->
    <g transform="translate(492 292)">
      <g class="cradle"><g class="float slowly">
        <path d="M-74 26C-104 24 -104 -8 -72 -10C-60 -30 -30 -22 -20 -10H34C46 -24 78 -20 80 -2C108 0 104 26 78 27Z" fill="var(--c4)" />
        <g transform="translate(0 -1) scale(1.120)"><Bunny /></g>
        <!-- It sleeps on under an umbrella. -->
        {#if wet > 0.01}
          <g transform="translate(26 4) rotate(7) scale({wet * 0.76})">
            <path d="M0 0V-96" stroke={tint('#fff6fb')} stroke-width="3.600" stroke-linecap="round" />
            <path d="M-92 -74C-84 -118 -44 -134 0 -134S84 -118 92 -74Q76 -86 60 -75Q46 -87 30 -76Q16 -87 0 -76Q-16 -87 -30 -76Q-46 -87 -60 -75Q-76 -86 -92 -74Z" fill={tint('#ff9fcf', 30)} />
            <path d="M0 -134C-18 -122 -29 -100 -30 -76Q-46 -87 -60 -75C-54 -104 -32 -126 0 -134C32 -126 54 -104 60 -75Q46 -87 30 -76C29 -100 18 -122 0 -134Z" fill={tint('#fff3fa', 30)} />
            <circle cy="-136" r="4.600" fill="#ffd76e" />
          </g>
        {/if}
        <path d="M-74 26C-104 24 -104 -6 -76 -9C-66 -18 -50 -12 -46 -3C-34 -12 -16 -8 -12 2C0 -8 20 -6 24 4C36 -8 60 -6 62 6C74 -2 98 8 78 27Z" fill="var(--c4)" />
        <path d="M-74 26C-98 25 -102 6 -92 -2C-90 14 -60 20 0 16C50 16 84 14 94 8C96 18 90 26 78 27Z" fill="var(--c2)" opacity=".8" />
        <path d="M-68 4q9 -9 18 -1M-26 6q8 -8 16 -1M40 6q8 -8 16 0" fill="none" stroke="var(--c1)" stroke-width="3" stroke-linecap="round" />
      </g></g>
    </g>
    <!-- A swing on a cloud of its own -->
    <g transform="translate(1030 236)">
      <g class="swing">
        <path d="M-24 0V108M24 0V108" stroke={tint('#fff6fb')} stroke-width="3" /><path d="M-24 0V108M24 0V108" stroke={tint('#f58fd0')} stroke-width="3" stroke-dasharray="5 7" />
        <path d="M-34 106H34a5 5 0 0 1 0 10H-34a5 5 0 0 1 0 -10Z" fill={tint('#f7b27d')} /><g transform="translate(0 94) scale(.86)"><path d={HEART} fill={tint('#ff86c6', 26)} /><path d="M-13 -7Q-13 -13 -8 -14" stroke="#fff" stroke-width="3" stroke-linecap="round" fill="none" opacity=".8" /></g>
        {#each [-24, 24] as x (x)}<path transform="translate({x} 62)" d="M0 0C-7 -7 -12 -4 -11 1C-10 5 -4 4 0 0C7 -7 12 -4 11 1C10 5 4 4 0 0Z" fill={tint('#b78ae6')} />{/each}
      </g>
      <path d="M-58 14C-82 12 -82 -14 -58 -16C-56 -40 -22 -46 -10 -30C6 -50 42 -40 40 -16C66 -18 74 12 48 14Z" fill="var(--c4)" /><path d="M-58 14C-82 12 -82 -6 -64 -12C-64 4 -38 6 20 4C44 3 56 0 62 -4C64 6 60 13 48 14Z" fill="var(--shade)" opacity=".55" />
      <path d="M-32 -12q8 -10 17 -3M4 -20q9 -8 17 0" fill="none" stroke="var(--c1)" stroke-width="3" stroke-linecap="round" />
    </g>

    <path d={BANKS.back} fill="url(#{id}-back)" />
    <path d={CURLS.back} fill="none" stroke="var(--c2)" stroke-width="3.200" stroke-linecap="round" />
    {#each sweets as plant (plant.habit.id)}{#if plant.isBack}{@render sweet(plant)}{/if}{/each}
    <path d={BANKS.front} fill="url(#{id}-front)" />
    <path d={CURLS.front} fill="none" stroke="var(--c2)" stroke-width="3.200" stroke-linecap="round" />
    {#each sweets as plant (plant.habit.id)}{#if !plant.isBack}{@render sweet(plant)}{/if}{/each}

    <g fill="#fff" pointer-events="none" opacity={air.open}>
      {#each glints as { x, y, size, delay }, i (i)}<g transform="translate({x} {y})" class={{ high: y < 250 && x < 1000 }}><path class="tw" style:animation-delay="{-delay}s" d={sparkle(size)} fill={i % 3 ? '#fff' : '#fff0a8'} /></g>{/each}
      <g transform="translate(1400 40)"><g class="shoot"><path d="M0 0Q60 -26 128 -42Q66 -14 0 0Z" fill="#fff" opacity=".7" /><path d={sparkle(12)} fill="#fff6c2" /></g></g>
    </g>
  </svg>
  <Falling weather={now} night={look.night} rain={look.night > 0.5 ? '#f6dcff' : '#9a6cc0'} />
  {@render children?.(shown)}
</div>

<style>
  .fair {
    transition: opacity 1.4s;
  }
  .cradle {
    transform: translate(calc(var(--wet) * 26px), calc(var(--wet) * 48px));
  }
  .fluff {
    fill: var(--c4);
  }
  /* Snow on a roof is its own shape a little higher, drawn behind it. */
  .sugar {
    fill: color-mix(in srgb, #fff, #6a4fa8 calc(var(--n) * 34%));
    opacity: var(--an-snow);
  }
  .rays {
    animation: turn 60s linear infinite;
  }
  .float {
    animation: float 9s ease-in-out infinite alternate;
  }
  .slowly {
    animation-duration: 13s;
    animation-direction: alternate-reverse;
  }
  .swing {
    animation: swing 3.8s ease-in-out infinite alternate;
  }
  .beam {
    transform-origin: 0 -192px;
    animation: beam 14s ease-in-out infinite alternate;
  }
  .shoot {
    opacity: 0;
    animation: shoot 11s ease-in infinite;
  }
  :global([data-resting]) :is(.rays, .float, .swing, .beam, .shoot) {
    animation-play-state: paused;
  }
  /* On a phone the greeting is written over these. */
  @media (max-width: 767px) {
    .high {
      display: none;
    }
    .castle {
      transform: scale(0.76);
    }
    .cradle {
      transform: translate(50px, 78px) scale(0.86);
    }
  }
  @keyframes turn {
    to {
      transform: rotate(360deg);
    }
  }
  @keyframes float {
    from {
      transform: translate(-8px, 10px) rotate(-3deg);
    }
    to {
      transform: translate(14px, -12px) rotate(3deg);
    }
  }
  @keyframes swing {
    from {
      transform: rotate(-8deg);
    }
    to {
      transform: rotate(8deg);
    }
  }
  @keyframes beam {
    from {
      transform: rotate(-9deg);
    }
    to {
      transform: rotate(12deg);
    }
  }
  @keyframes shoot {
    0%,
    78% {
      opacity: 0;
      transform: none;
    }
    82% {
      opacity: 1;
    }
    100% {
      opacity: 0;
      transform: translate(-560px, 210px);
    }
  }
</style>
