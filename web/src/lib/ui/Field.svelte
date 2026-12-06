<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";
  import TextInput from "./TextInput.svelte";

  // A labelled input: the label wraps the input, so it names it for screen readers and `getByLabel`.
  let {
    label,
    value = $bindable(""),
    focus = false,
    type,
    ...rest
  }: { label: string; value?: string; focus?: boolean } & HTMLInputAttributes = $props();
</script>

<TextInput {label} bind:value type={type ?? undefined} autofocus={focus} attrs={rest} />
