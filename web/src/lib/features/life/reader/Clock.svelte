<script lang="ts">
  import { usePlanner } from '../../../life/planner.svelte';

  /** The time, a minute at a time. */
  const planner = usePlanner();
  let now = $state.raw(new Date());
  $effect(() => {
    const timer = setInterval(() => (now = new Date()), 10_000);
    return () => clearInterval(timer);
  });
</script>

<time>{planner.f.clock(now.getHours() + now.getMinutes() / 60)}</time>
