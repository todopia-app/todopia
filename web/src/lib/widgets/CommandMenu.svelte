<script lang="ts">
  import type { ComponentProps } from "svelte";
  import { loadCommandMenu, loadedCommandMenu } from "./command-menu-chunk";
  import type CommandMenuView from "./CommandMenuView.svelte";

  // A menu of commands, rendered by its lazy chunk (`CommandMenuView`, the same props): in the same flush once the chunk
  // has loaded (at idle), complete with its icons, else as soon as it has; a failed load closes it, so the next open retries.
  const props: ComponentProps<typeof CommandMenuView> = $props();
  const loaded = loadedCommandMenu()?.default;
  let View = $state.raw(loaded);
  if (!loaded) void loadCommandMenu().then((m) => (View = m.default), () => props.onclose());
</script>

{#if View}<View {...props} />{/if}
