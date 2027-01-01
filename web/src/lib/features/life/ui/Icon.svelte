<script lang="ts">
  import { ICONS } from './icons';

  /** An icon by the name the planner's data gives it; an unknown name still shows something pleasant. */
  let { name, size = 18, strokeWidth = 1.7 }: { name: string; size?: number; strokeWidth?: number } = $props();

  const Picture = $derived(ICONS[name] ?? ICONS.sparkles!);
</script>

<Picture {size} {strokeWidth} />
