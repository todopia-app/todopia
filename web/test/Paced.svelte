<script lang="ts">
  import type { ComponentProps } from "svelte";
  import { providePace } from "../src/lib/features/life/art/pace";
  import Lake from "../src/lib/features/life/art/Lake.svelte";

  /** The lake, shown by somebody who may be in a hurry. */
  let { isHurried, ...lake }: ComponentProps<typeof Lake> & { isHurried: boolean } = $props();
  providePace(() => isHurried);
</script>

<Lake {...lake} />
