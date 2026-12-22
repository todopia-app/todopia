<script lang="ts">
  // Stands for the sign-in screens' game (`features/auth/SurfStage.browser.test.ts`): "drawn" when the test says so.
  let { ready }: { ready: (on: boolean) => void } = $props();
</script>

<button onclick={() => ready(true)}>drawn</button>
