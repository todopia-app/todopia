<script lang="ts">
  /** Stands on 0,0. `open` is how far the slit of the dome is open, 0 to 1. */
  let { open }: { open: number } = $props();
  const id = $props.id();
  const SLIT = "M-13 -67C2 -52 11 -28 11 -1H43C43 -26 34 -48 11 -66Z";
</script>

<defs>
  <radialGradient id="{id}-beam">
    <stop stop-color="#fff3d8" stop-opacity=".5" />
    <stop offset=".5" stop-color="#e3ebff" stop-opacity=".16" />
    <stop offset="1" stop-color="#e3ebff" stop-opacity="0" />
  </radialGradient>
  <radialGradient id="{id}-halo">
    <stop stop-color="#ffd98c" stop-opacity=".55" />
    <stop offset="1" stop-color="#ffd98c" stop-opacity="0" />
  </radialGradient>
  <linearGradient id="{id}-dome">
    <stop offset=".34" stop-color="var(--b1)" />
    <stop offset="1" stop-color="var(--b2)" />
  </linearGradient>
  <linearGradient id="{id}-inside" x2="0" y2="1">
    <stop stop-color="#ffb866" />
    <stop offset="1" stop-color="#ffe7ad" />
  </linearGradient>
</defs>

<g opacity={open}>
  <g transform="translate(28 -92) rotate(-58)"><ellipse class="tw beam" cx="150" rx="260" ry="26" fill="url(#{id}-beam)" /></g>
  <circle cx="26" cy="-88" r="92" fill="url(#{id}-halo)" />
</g>

<!-- The wing with the small dome, where the maps are -->
<g transform="translate(118 0)">
  <path d="M-19 -27A19 19 0 0 1 19 -27Z" fill="url(#{id}-dome)" />
  <path d="M0 -46V-27" stroke="var(--b2)" stroke-width="1.4" />
  <rect x="-50" y="-27" width="76" height="28" fill="var(--b2)" />
  <path d="M-54 -31H30V-26H-54Z" fill="var(--b1)" />
</g>
{#each [78, 96, 114, 130] as x, i (x)}
  <rect {x} y="-20" width="8" height="12" rx="1.5" fill="var(--r2)" />
  <rect class="lit" {x} y="-20" width="8" height="12" rx="1.5" fill={i === 2 ? "#ffc56f" : "#ffe3a3"} />
{/each}

<!-- The great dome -->
<rect x="-60" y="-46" width="120" height="47" fill="var(--b1)" />
<path d="M8 -46H60V1H22Q26 -22 8 -46Z" fill="var(--b2)" />
<path d="M-62 -49A62 62 0 0 1 62 -49Z" fill="url(#{id}-dome)" />
<path d="M-6 -110C-30 -96 -40 -72 -41 -49M-9 -110C-46 -100 -58 -70 -58 -49M12 -110C47 -98 56 -72 57 -49" fill="none" stroke="var(--b2)" stroke-width="1.5" opacity=".65" />
<g transform="translate(0 -48)">
  <path d={SLIT} fill="#1b2450" />
  <g opacity={open}>
    <path d={SLIT} fill="url(#{id}-inside)" />
    <g transform="rotate(36 22 -26)">
      <rect x="15" y="-60" width="14" height="46" rx="2" fill="#2b3769" />
      <rect x="13" y="-64" width="18" height="7" rx="2" fill="#46558f" />
      <rect x="17" y="-56" width="3" height="40" fill="#5f70b0" />
    </g>
  </g>
  <path d={SLIT} fill="var(--b1)" style:transform-origin="6px 0" style:transform="scaleX({1 - open})" />
  <path d={SLIT} fill="none" stroke="var(--b2)" stroke-width="2.4" stroke-linejoin="round" />
</g>
<path d="M-67 -52H67V-44H-67Z" fill="var(--b1)" />
<path d="M-67 -46H67V-42H-67Z" fill="var(--b2)" />
<path d="M-60 -42H60V-37H-60Z" fill="var(--r2)" opacity=".28" />

<!-- Door, windows, the terrace -->
<path d="M-12 1V-19A9 9 0 0 1 6 -19V1Z" fill="var(--r2)" />
<g class="lit">
  <path d="M-9.5 1V-18.5A6.5 6.5 0 0 1 3.5 -18.5V1Z" fill="#ffd98c" />
  <path d="M-10 1H4L16 11H-26Z" fill="#ffd98c" opacity=".34" />
</g>
{#each [-44, -28, 24, 42] as x (x)}
  <rect {x} y="-30" width="7" height="14" rx="3.5" fill="var(--r2)" />
  <rect class="lit" {x} y="-30" width="7" height="14" rx="3.5" fill="#ffe3a3" />
{/each}
<path d="M-128 -13H-62M-128 -13V1M-112 -13V1M-96 -13V1M-80 -13V1" stroke="var(--b2)" stroke-width="1.8" fill="none" />

<style>
  /* Lights go on with the night. */
  .lit {
    opacity: calc(var(--n) * 1.1);
  }
  .beam {
    animation-duration: 7s;
    animation-name: beam;
  }
  @keyframes beam {
    from {
      opacity: 0.6;
    }
    to {
      opacity: 1;
    }
  }
</style>
