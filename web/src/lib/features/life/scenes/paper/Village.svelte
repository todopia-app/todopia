<script lang="ts">
  import { clamp } from '../../../../life/domain/misc';
  import { pen } from './ink';

  /** The village on the hill, right of the bridge: houses on three terraces under a church. */
  let { hour, gloom, dry }: { hour: number; /** Dark clouds light the windows, 0 to 1. */ gloom: number; /** 0 in rain and snow: nobody hangs out the washing. */ dry: number } = $props();

  /** `x`, `y`: where the left front corner stands; the long side runs to the right for `deep`. */
  const HOUSES = [
    { x: 1008, y: 296, wide: 26, high: 24, roof: 15, deep: 30 },
    { x: 1176, y: 268, wide: 24, high: 24, roof: 15, deep: 34 },
    { x: 1252, y: 286, wide: 28, high: 26, roof: 16, deep: 30 },
    { x: 926, y: 340, wide: 30, high: 28, roof: 18, deep: 36 },
    { x: 1040, y: 338, wide: 32, high: 34, roof: 19, deep: 32 },
    { x: 1134, y: 326, wide: 30, high: 30, roof: 18, deep: 40 },
    { x: 1232, y: 336, wide: 32, high: 32, roof: 18, deep: 34 },
    { x: 1326, y: 338, wide: 28, high: 28, roof: 16, deep: 32 },
    { x: 852, y: 388, wide: 34, high: 32, roof: 20, deep: 42 },
    { x: 970, y: 390, wide: 36, high: 38, roof: 21, deep: 40 },
    { x: 1084, y: 386, wide: 34, high: 34, roof: 20, deep: 44 },
    { x: 1200, y: 392, wide: 36, high: 36, roof: 21, deep: 40 },
    { x: 1312, y: 390, wide: 34, high: 34, roof: 19, deep: 42 }
  ];
  const drawn = HOUSES.map(({ x, y, wide, high, roof, deep }, i) => {
    const hand = pen(40 + i);
    const top = y - high;
    const front = [[x, y], [x, top], [x + wide / 2, top - roof], [x + wide, top], [x + wide, y]] as const;
    const side = [[x + wide, y], [x + wide, top], [x + wide + deep, top], [x + wide + deep, y]] as const;
    const tiles = [[x + wide / 2, top - roof], [x + wide / 2 + deep, top - roof], [x + wide + deep + 3, top + 2], [x + wide + 1.5, top + 2]] as const;
    const eave = [[x + wide / 2, top - roof - 1], [x - 3, top + 3]] as const;
    const panes = [[x + wide / 2 - 3.5, top + 5], ...(deep > 33 ? [[x + wide + deep * 0.22, top + 8], [x + wide + deep * 0.62, top + 8]] : [[x + wide + deep * 0.38, top + 8]])] as [number, number][];
    const windows = panes.map(([left, up]) => `M${left} ${up}h7v9h-7Z`).join('');
    const door = `M${x + wide / 2 - 4} ${y}v-9q4 -4 8 0v9`;
    const rows = [0.36, 0.68].map((share) => `M${x + wide / 2 + (wide / 2) * share + 3} ${top - roof * (1 - share)}l${deep - 8} 0`).join('');
    return {
      paper: `${hand.wash(front)}${hand.wash([side[0], side[1], tiles[0], tiles[1], tiles[2], side[3]])}`,
      wall: hand.wash(front),
      shade: hand.wash(side),
      roof: hand.wash(tiles),
      windows,
      ink: hand.sides(front) + hand.sides(side.slice(1), false) + hand.sides(tiles) + hand.sides(eave, false) + windows + door + rows + hand.hatch(x + wide + deep - 9, top + 6, 8, high - 7, 5),
      lit: 17.8 + hand.luck() * 3
    };
  });

  const church = pen(8);
  const TOWER = [[1096, 262], [1096, 172], [1122, 172], [1122, 262]] as const;
  const SPIRE = [[1092, 173], [1109, 112], [1126, 173]] as const;
  const NAVE = [[1122, 262], [1122, 226], [1172, 226], [1172, 262]] as const;
  const NAVE_ROOF = [[1122, 204], [1164, 204], [1177, 228], [1122, 228]] as const;
  const churchInk = [TOWER, SPIRE, NAVE, NAVE_ROOF].map((shape) => church.sides(shape)).join('') + 'M1104 196v-9q5 -6 10 0v9ZM1109 112v-13M1105 105h8M1134 252v-10q3.500 -4 7 0v10ZM1152 252v-10q3.500 -4 7 0v10Z' + church.hatch(1114, 182, 8, 76, 5.4);

  const TREES = [
    { x: 906, y: 346, high: 52 },
    { x: 1086, y: 300, high: 58 },
    { x: 1222, y: 292, high: 48 },
    { x: 1302, y: 340, high: 54 },
    { x: 1396, y: 372, high: 62 },
    { x: 1054, y: 398, high: 44 },
    { x: 1176, y: 398, high: 40 }
  ];
  const cypress = (high: number) => `M0 0C-11 ${-high * 0.24} -8 ${-high * 0.7} 0 ${-high}C8 ${-high * 0.7} 11 ${-high * 0.24} 0 0Z`;
  const needles = (high: number) => `M-4 ${-high * 0.2}l4 -7M3 ${-high * 0.3}l-3 -8M-3 ${-high * 0.46}l3 -7M2 ${-high * 0.6}l-2 -7`;
  const light = (on: number) => Math.max(clamp((hour - on) * 2, 0, 1), clamp((6.6 - hour) * 1.4, 0, 1), gloom);
</script>

<path d="M760 408C850 392 900 336 1000 300C1050 278 1072 256 1120 250C1190 244 1250 262 1310 288C1350 306 1390 330 1408 350L1412 420C1200 440 960 430 760 408Z" fill="var(--paper)" />
<path d="M764 410C850 396 902 340 1002 304C1052 282 1076 259 1122 254C1190 248 1252 266 1310 292C1352 310 1390 332 1410 352L1406 424C1200 440 960 432 764 410Z" fill="var(--hill)" fill-opacity=".72" stroke="var(--hill)" stroke-width="3" stroke-opacity=".5" />
<path d="M800 404C880 372 960 356 1060 352S1300 356 1408 380L1406 424C1200 440 960 432 800 404Z" fill="var(--sap)" fill-opacity=".34" />
<path d="M760 408C850 392 900 336 1000 300C1050 278 1072 256 1120 250C1190 244 1250 262 1310 288C1350 306 1390 330 1408 350" fill="none" stroke="var(--line)" stroke-width="1.500" stroke-linecap="round" stroke-dasharray="210 9 74 6" />
<path d="M820 398q40 -10 60 -26M1290 300l14 6M1330 316l16 8M880 366l12 -7M1370 352l12 6M960 326l14 -7" fill="none" stroke="var(--line)" stroke-width="1.200" stroke-linecap="round" opacity=".6" />

<!-- The church -->
<path d="{church.wash(TOWER)}{church.wash(SPIRE)}{church.wash(NAVE)}{church.wash(NAVE_ROOF)}" fill="var(--paper)" />
<path d="{church.wash(TOWER)}{church.wash(NAVE)}" fill="var(--wall)" fill-opacity=".8" />
<path d={church.wash([[1113, 262], [1113, 172], [1122, 172], [1122, 262]])} fill="var(--m2)" fill-opacity=".4" />
<path d="{church.wash(SPIRE)}{church.wash(NAVE_ROOF)}" fill="var(--roof)" fill-opacity=".84" stroke="var(--roof)" stroke-width="1.600" stroke-opacity=".5" />
<path d="M1104 196v-9q5 -6 10 0v9ZM1134 252v-10q3.500 -4 7 0v10ZM1152 252v-10q3.500 -4 7 0v10Z" fill="#ffd473" opacity={light(18.4)} />
<path d={churchInk} fill="none" stroke="var(--line)" stroke-width="1.500" stroke-linecap="round" />

{#each drawn as { paper, wall, shade, roof, windows, ink, lit }, i (i)}
  <path d={paper} fill="var(--paper)" />
  <path d={wall} fill="var(--wall)" fill-opacity=".8" />
  <path d={shade} fill="color-mix(in srgb, var(--wall), var(--m2) 42%)" fill-opacity=".78" />
  <path d={roof} fill="var(--roof)" fill-opacity={i % 3 ? 0.84 : 0.66} stroke="var(--roof)" stroke-width="1.600" stroke-opacity=".5" />
  <path d={windows} fill="#ffd473" opacity={light(lit)} />
  <path d={ink} fill="none" stroke="var(--line)" stroke-width="1.450" stroke-linecap="round" />
  {#if TREES[i - 6]}{@render tree(TREES[i - 6]!)}{/if}
{/each}

<!-- Washing on a line -->
<path d="M930 380Q950 388 968 378" fill="none" stroke="var(--line)" stroke-width="1.100" />
<g opacity={dry}><g class="washing"><path d="M935 383l9 2l-1 12l-8 -1ZM947 386h9v10h-8Z" fill="var(--cloud)" /><path d="M935 383l9 2l-1 12l-8 -1ZM947 386h9v10h-8Z" fill="none" stroke="var(--line)" stroke-width="1.100" /></g></g>

<!-- Smoke -->
<g fill="none" stroke="var(--line)" stroke-width="1.300" stroke-linecap="round">
  <path class="smoke" d="M1014 330C1006 320 1020 314 1012 302C1006 293 1018 288 1014 278" />
  <path class="smoke later" d="M1244 336C1236 326 1250 320 1242 308C1236 299 1248 294 1244 284" />
</g>

{#snippet tree({ x, y, high }: (typeof TREES)[number])}
  <g transform="translate({x} {y})">
    <path d={cypress(high)} fill="var(--tree)" fill-opacity=".86" stroke="var(--tree)" stroke-width="2.400" stroke-opacity=".4" transform="translate(1.500 1)" />
    <path d="{cypress(high)}{needles(high)}" fill="none" stroke="var(--line)" stroke-width="1.300" stroke-linecap="round" />
  </g>
{/snippet}

<style>
  .washing {
    transform-origin: 946px 380px;
    animation: wave 3.4s ease-in-out infinite alternate;
  }
  .smoke {
    opacity: 0;
    animation: smoke 6s ease-out infinite;
  }
  .later {
    animation-delay: 3s;
  }
  :global([data-resting]) :is(.washing, .smoke) {
    animation-play-state: paused;
  }
  @keyframes wave {
    from {
      transform: skewX(-9deg);
    }
    to {
      transform: skewX(10deg);
    }
  }
  @keyframes smoke {
    0% {
      opacity: 0;
      transform: translateY(8px);
    }
    40% {
      opacity: 0.6;
    }
    100% {
      opacity: 0;
      transform: translate(7px, -16px);
    }
  }
</style>
