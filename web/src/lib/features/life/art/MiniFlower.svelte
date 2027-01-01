<script lang="ts">
  import type { FlowerId } from '../../../life/domain/types';
  import Flower from './Flower.svelte';

  interface Props {
    type: FlowerId;
    color: string;
    /** How much of the habit is done, 0 to 1; at 1 the flower is open. */
    progress?: number;
    /** Width in pixels. */
    size?: number;
  }
  let { type, color, progress = 1, size = 74 }: Props = $props();

  const isOpen = $derived(progress >= 1);
</script>

<svg class="mini" width={size} height={size * 1.4} viewBox="-37 -128 74 132" aria-hidden="true">
  <Flower {type} {color} bloom={isOpen} growth={isOpen ? 0.88 : 0.34 + 0.3 * Math.max(0, progress)} />
</svg>
