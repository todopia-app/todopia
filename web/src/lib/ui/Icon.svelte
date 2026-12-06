<script lang="ts">
  import { ICONS, type IconName } from "./icons";

  // A Feather icon (spec M2a §3.3), drawn in `currentColor`. Decorative (`aria-hidden`) unless it
  // has a `label`; inside a labelled button, leave `label` off. A shell icon is drawn by `name`; a
  // lazy chunk's own icon is its raw inner markup in `paths` (constants beside that chunk, so the
  // shell's table stays small).
  type Props = ({ name: IconName; paths?: never } | { paths: string; name?: never }) & { size?: number; label?: string };
  let { name, paths, size = 18, label }: Props = $props();
</script>

<svg
  viewBox="0 0 24 24"
  width={size}
  height={size}
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  role={label ? "img" : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : "true"}
>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- constant markup from icons.ts or a lazy module's icon constant, never user input -->
  {@html paths ?? (name === undefined ? "" : ICONS[name])}
</svg>

<style>
  svg {
    flex: none;
  }
</style>
