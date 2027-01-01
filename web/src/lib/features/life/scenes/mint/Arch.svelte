<script lang="ts">
  import { ARCH, BUSH, FAN, STAGHORN, THICKET } from "./reef";
  import { coral, mound, plates, tubes } from "./Growth.svelte";

  /** A rock arch in the haze with a garden of corals on its shoulders; its feet stand on the sand at y 420. */
  const hazy = (colour: string, share = 26) => `color-mix(in srgb, var(--${colour}), var(--arch2) ${share}%)`;
</script>

{@render coral(FAN, 1176, 218, 1.24, hazy("rose", 34), 16)}
{@render coral(THICKET, 1130, 196, 0.86, hazy("weed", 40), 4)}
{@render coral(STAGHORN, 972, 190, 1.12, hazy("coral", 20), -8)}
{@render coral(THICKET, 1004, 184, 0.72, hazy("rose", 40), 10)}
{@render coral(FAN, 846, 272, 0.94, hazy("rose", 46), -28)}
<path d={ARCH.stone} fill="var(--arch2)" />
<path d={ARCH.shade} fill="var(--arch3)" opacity=".8" />
<path d={ARCH.lit} fill="var(--arch1)" opacity=".9" />
<path d={ARCH.clefts} fill="var(--arch3)" opacity=".5" />
<!-- The garden on its shoulders -->
{@render plates(898, 222, 1.24, hazy("coral", 26))}
{@render mound(944, 204, 19, hazy("weed", 26))}
{@render mound(980, 188, 25, hazy("rose", 16))}
{@render mound(1014, 184, 15, hazy("coral", 22))}
{@render tubes(1112, 192, 0.86, hazy("coral", 10))}
{@render mound(1144, 206, 23, hazy("weed", 22))}
{@render mound(1176, 216, 15, hazy("rose", 24))}
{@render plates(1232, 282, 0.84, hazy("weed", 40))}
<!-- What hangs in it -->
{@render coral(BUSH, 1044, 270, 0.44, hazy("coral", 30), 172)}
<!-- At its feet -->
{@render coral(THICKET, 812, 424, 1, hazy("coral", 14), -12)}
{@render mound(858, 430, 27, hazy("rose", 18))}
{@render mound(906, 432, 17, hazy("weed", 22))}
{@render coral(BUSH, 1184, 430, 0.62, hazy("weed", 20), -8)}
{@render tubes(1220, 432, 1, hazy("rose", 14))}
{@render mound(1256, 432, 24, hazy("coral", 30))}
