<script lang="ts">
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { Snippet } from 'svelte';
  import { usePlanner } from '../../../../life/planner.svelte';

  interface Props {
    /** `month` → “Previous month”, “Next month”. */
    what: 'month' | 'week' | 'day' | 'entry';
    onearlier: () => void;
    onlater: () => void;
    canEarlier?: boolean;
    canLater?: boolean;
    size?: number;
    /** Between the arrows. */
    children?: Snippet;
  }
  let { what, onearlier, onlater, canEarlier = true, canLater = true, size = 17, children }: Props = $props();
  const t = $derived(usePlanner().t.common);
</script>

<div class="row">
  <button class="ib" aria-label={t.previous[what]} disabled={!canEarlier} onclick={onearlier}><ChevronLeft {size} /></button>
  {@render children?.()}
  <button class="ib" aria-label={t.next[what]} disabled={!canLater} onclick={onlater}><ChevronRight {size} /></button>
</div>
