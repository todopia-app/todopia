<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** 0 to 1. */
    value: number;
    size?: number;
    /** Thickness of the line. */
    width?: number;
    color: string;
    /** Colour of the empty part; without it a pale version of `color`. */
    track?: string;
    children?: Snippet;
  }
  let { value, size = 40, width = 3, color, track, children }: Props = $props();

  const radius = $derived((size - width) / 2);
  const length = $derived(2 * Math.PI * radius);
  const share = $derived(Math.min(1, Math.max(0, value || 0)));
</script>

<span class="dialring" style:width="{size}px" style:height="{size}px">
  <svg width={size} height={size} aria-hidden="true">
    <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={track ?? color} stroke-opacity={track ? 1 : 0.24} stroke-width={width} />
    <circle
      class="ringp"
      cx={size / 2}
      cy={size / 2}
      r={radius}
      fill="none"
      stroke={color}
      stroke-width={width}
      stroke-linecap="round"
      stroke-dasharray={length}
      stroke-dashoffset={length * (1 - share)}
      opacity={share > 0.004 ? 1 : 0}
    />
  </svg>
  <i>{@render children?.()}</i>
</span>
