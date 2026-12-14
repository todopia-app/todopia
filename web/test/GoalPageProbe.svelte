<script lang="ts">
  import { untrack } from "svelte";

  // A stand-in for the goals chunk's `GoalPage` (app/GoalHost.browser.test.ts): the props the host gives it, and the
  // times its Log progress opener ran.
  let { goalId, today, onlog }: { goalId: string; today: string; onlog: (open: () => void) => void } = $props();
  let opened = $state(0);
  untrack(() => onlog(() => opened++));
</script>

<section aria-label="Goal probe" data-goal={goalId} data-today={today} data-log-opened={opened}></section>
