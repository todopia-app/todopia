<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** The part of the drawing that is shown, as a `viewBox`. Its bottom is the ground. */
    box: string;
    /** Width in pixels. */
    size?: number | undefined;
    /** The colours of the hour a plant of a scene asks for: `--n` and whatever else it reads. */
    style?: string;
    children?: Snippet;
  }
  /** What every small plant of a card stands in: the place `MiniFlower` takes, whatever is drawn in it. */
  let { box, size = 74, style, children }: Props = $props();
</script>

<svg class="mini still" width={size} height={size * 1.4} viewBox={box} preserveAspectRatio="xMidYMax meet" aria-hidden="true" {style}>{@render children?.()}</svg>

<style>
  /* A plant of a scene comes up late, twinkles, and has a glow and tendrils around itself. On a card it is simply there. */
  svg.still :global(*) {
    animation: none;
  }
  svg.still :global(.around) {
    display: none;
  }
</style>
