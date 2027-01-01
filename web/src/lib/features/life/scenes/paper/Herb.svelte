<script lang="ts">
  import type { FlowerId } from '../../../../life/domain/types';
  import { mix, WHITE } from '../../art/colour';
  import { BUD, BUD_LINES, PLATES } from './herbs';

  interface Props {
    type: FlowerId;
    color: string;
    /** How big it is drawn, 0 to 1. */
    growth: number;
    /** Inked and washed; a pencil sketch otherwise. */
    painted: boolean;
    delay: number;
  }
  /** A plant from a herbarium. It stands on 0,0. */
  let { type, color, growth, painted, delay }: Props = $props();

  const plate = $derived(PLATES[type]);
  const tones = $derived({ plain: color, light: mix(color, WHITE, 0.34), deep: mix(color, '#3a2a2e', 0.2), core: '#dca53a' });
  const petals = $derived(plate.petals.map(({ d }) => d).join(''));
  const leaves = $derived(plate.leaves.join(''));
</script>

<g class={['herb', { painted }]} style:--g={growth} style:--d="{delay}s">
  <g class="size">
    <g class="sway" style:--d="{delay}s">
      <!-- Bare paper, so that the view behind does not show through -->
      <g class="bare" fill="var(--paper)" stroke="var(--paper)" stroke-width="5" stroke-linejoin="round">
        <path d={leaves} /><path d={plate.stem} fill="none" />
        <path transform="translate(0 {plate.top})" d={BUD} />
        <g transform="translate(0 {plate.top})"><path class="opens" d={petals} /></g>
      </g>
      <!-- The pencil -->
      <g class="pencil" fill="none" stroke="var(--pencil)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="{plate.stem}{leaves}" />
        <path d={plate.veins} stroke-width="1" />
        <g transform="translate(0 {plate.top})"><path d={BUD} /><path d={BUD_LINES} stroke-width="1" /></g>
      </g>
      <!-- The brush, then the pen -->
      <g class="brush">
        <path d={leaves} transform="translate(2.2 1.6)" fill="var(--sap)" fill-opacity=".8" stroke="var(--sap)" stroke-width="2.4" stroke-opacity=".45" stroke-linejoin="round" />
        <path d={plate.stem} fill="none" stroke="var(--sap)" stroke-width="4.6" stroke-linecap="round" opacity=".7" transform="translate(1.4 0)" />
        <g transform="translate(1.8 {plate.top + 1.4})">
          <g class="opens">
            {#each plate.petals as { d, tone }, i (i)}<path {d} fill={tones[tone]} fill-opacity=".84" stroke={tones[tone]} stroke-width="2.2" stroke-opacity=".4" stroke-linejoin="round" />{/each}
          </g>
        </g>
      </g>
      <g class="pen" fill="none" stroke="var(--line)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
        <path d="{plate.stem}{leaves}" />
        <path d={plate.veins} stroke-width="1.1" />
        <g transform="translate(0 {plate.top})"><g class="opens"><path d={petals} /><path d={plate.lines} stroke-width=".9" opacity=".8" /></g></g>
      </g>
    </g>
    <g class="tape"><path d="M-17 -9L17 -14L18.500 -4.500L-15.500 0.500Z" fill={mix(color, WHITE, 0.42)} fill-opacity=".86" /><path d="M-10 -10L-8.600 -0.600M-3 -11L-1.600 -1.600M4 -12L5.400 -2.600M11 -13L12.400 -3.600" stroke={color} stroke-width="2" opacity=".5" /></g>
  </g>
</g>

<style>
  .herb {
    animation: drawn 0.9s ease-out var(--d) backwards;
  }
  .size {
    transform: scale(calc(0.34 + var(--g) * 0.66));
    transition: transform 1.1s var(--sp);
  }
  .bare {
    opacity: 0.82;
  }
  .painted .bare {
    opacity: 1;
  }
  .bare .opens {
    opacity: 0;
  }
  .painted .bare .opens {
    opacity: 1;
  }
  .pencil {
    transition: opacity 0.5s 0.15s;
  }
  .painted .pencil {
    opacity: 0;
  }
  .brush,
  .pen,
  .tape {
    opacity: 0;
    transition: opacity 0.5s;
  }
  .painted :is(.pen, .tape) {
    opacity: 1;
  }
  .painted .brush {
    opacity: 1;
    transition: opacity 0.9s 0.25s;
  }
  .opens {
    transform: scale(0.2);
    transition: transform 0.5s ease-in;
  }
  .painted .opens {
    transform: none;
    transition: transform 1s var(--sp) 0.1s;
  }
  @keyframes drawn {
    from {
      opacity: 0;
    }
  }
</style>
