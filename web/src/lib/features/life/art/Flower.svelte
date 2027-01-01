<script lang="ts">
  import type { FlowerId } from '../../../life/domain/types';
  import FlowerHead from './FlowerHead.svelte';

  interface Props {
    type: FlowerId;
    color: string;
    /** How tall it stands, 0 to 1. */
    growth?: number;
    /** Open; a bud otherwise. Changing it opens or closes the flower. */
    bloom?: boolean;
    /** Seconds before it sprouts; it also sets its place in the swaying. */
    delay?: number;
  }
  /** A flower that stands on 0,0 and is up to 125 tall. Put it inside an `<svg>`; `MiniFlower` brings its own. */
  let { type, color, growth = 1, bloom = false, delay = 0 }: Props = $props();
</script>

<g class={['flower', { bloom }]} style:--g={growth} style:--d="{delay}s">
  <g class="sway">
    <g class="stem"><path d="M0 2C2.6 -30 -2.6 -62 0 -92" fill="none" stroke="#3b8048" stroke-width="4.4" stroke-linecap="round" /></g>
    <g class="leaves">
      <path d="M0 -24C-8 -42 -24 -43 -31 -38C-26 -26 -13 -19 0 -24Z" fill="#33753f" />
      <path d="M0 -28C8 -45 24 -46 31 -41C26 -29 13 -23 0 -28Z" fill="#5da166" />
    </g>
    <g class="head">
      <g class="bud">
        <path d="M0 6C-9 1 -9 -12 0 -22C9 -12 9 1 0 6Z" fill="#5a9a62" />
        <path d="M0 -8C-4 -13 -3.4 -20 0 -25C3.4 -20 4 -13 0 -8Z" fill={color} />
        <path d="M0 6C-7 2 -9 -5 -7 -11C-2 -8 0 -1 0 6Z" fill="#3b8048" />
      </g>
      <g class="petals"><FlowerHead {type} {color} /></g>
    </g>
  </g>
</g>
