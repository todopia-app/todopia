<script lang="ts">
  import { VESSELS } from './vessels';

  /** What every drink of one picture is painted with: once for all of them, under the picture's own `id`. */
  let { id }: { id: string } = $props();
  /** Inside the rim of what one cannot look through; the whole body of a glass. */
  const OPAQUE = ['cappuccino', 'espresso', 'mug'] as const;
  const CLEAR = ['latte', 'iced', 'press', 'pourover'] as const;
</script>

<defs>
  <!-- The round of a vessel: the street's blue edge on the left, the lamp on the right. -->
  <linearGradient id="{id}-round"><stop stop-color="#93a9c4" stop-opacity=".34" /><stop offset=".05" stop-color="#2a150c" stop-opacity=".5" /><stop offset=".3" stop-color="#2a150c" stop-opacity=".24" /><stop offset=".56" stop-color="#2a150c" stop-opacity="0" /><stop offset=".78" stop-color="#fff0d2" stop-opacity=".34" /><stop offset=".9" stop-color="#fff0d2" stop-opacity=".08" /><stop offset="1" stop-color="#2a150c" stop-opacity=".3" /></linearGradient>
  <linearGradient id="{id}-under" x2="0" y2="1"><stop offset=".45" stop-color="#2a150c" stop-opacity="0" /><stop offset="1" stop-color="#2a150c" stop-opacity=".42" /></linearGradient>
  <linearGradient id="{id}-inside" x2="0" y2="1"><stop stop-color="#5b4636" /><stop offset="1" stop-color="#d9c5aa" /></linearGradient>
  <linearGradient id="{id}-glass"><stop stop-color="#dbe7f0" stop-opacity=".62" /><stop offset=".07" stop-color="#dbe7f0" stop-opacity=".12" /><stop offset=".5" stop-color="#dbe7f0" stop-opacity=".05" /><stop offset=".86" stop-color="#fff0d6" stop-opacity=".12" /><stop offset=".95" stop-color="#fff0d6" stop-opacity=".5" /><stop offset="1" stop-color="#fff0d6" stop-opacity=".3" /></linearGradient>
  <linearGradient id="{id}-coffee" x2="0" y2="1"><stop stop-color="#6b3a1d" /><stop offset=".35" stop-color="#3a1c0e" /><stop offset="1" stop-color="#1f0e07" /></linearGradient>
  <linearGradient id="{id}-layers" x2="0" y2="1"><stop stop-color="#fbf1e0" /><stop offset=".2" stop-color="#f3e0c4" /><stop offset=".24" stop-color="#a2673c" /><stop offset=".4" stop-color="#8a5029" /><stop offset=".56" stop-color="#c99a6c" /><stop offset=".78" stop-color="#ecd7b8" /><stop offset="1" stop-color="#f6ead4" /></linearGradient>
  <linearGradient id="{id}-cold" x2="0" y2="1"><stop stop-color="#4b2714" /><stop offset=".34" stop-color="#6e3f22" /><stop offset=".62" stop-color="#b98355" /><stop offset="1" stop-color="#e9d2b1" /></linearGradient>
  <radialGradient id="{id}-crema" cy=".42"><stop stop-color="#cf9150" /><stop offset=".72" stop-color="#b06f35" /><stop offset="1" stop-color="#6b3818" /></radialGradient>
  <radialGradient id="{id}-contact"><stop stop-color="#0f0603" stop-opacity=".78" /><stop offset=".6" stop-color="#0f0603" stop-opacity=".5" /><stop offset="1" stop-color="#0f0603" stop-opacity="0" /></radialGradient>
  <linearGradient id="{id}-mirror" x2="0" y2="1"><stop offset=".2" stop-color="#f3dfc4" stop-opacity="0" /><stop offset="1" stop-color="#f3dfc4" stop-opacity=".3" /></linearGradient>
  <linearGradient id="{id}-steam" x2="0" y2="1"><stop stop-color="#fff6e8" stop-opacity="0" /><stop offset=".45" stop-color="#fff6e8" stop-opacity=".34" /><stop offset="1" stop-color="#fff6e8" stop-opacity="0" /></linearGradient>
  {#each OPAQUE as drink (drink)}
    {@const { y, rx, ry } = VESSELS[drink].rim}
    <clipPath id="{id}-{drink}"><ellipse cy={y + 0.3} rx={rx - 2} ry={ry - 1.3} /></clipPath>
  {/each}
  {#each CLEAR as drink (drink)}<clipPath id="{id}-{drink}"><path d={VESSELS[drink].body} /></clipPath>{/each}
</defs>
