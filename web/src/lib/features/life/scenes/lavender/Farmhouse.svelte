<script lang="ts">
  /** One stone farmhouse and its tree, small, where the rows meet. It stands on 0,0. `lamp`: how dark the weather makes it inside; `snow`: how much lies on its roofs. */
  let { lamp = 0, snow = 0 }: { lamp?: number; snow?: number } = $props();
  const dim = (color: string, share: number) => `color-mix(in srgb, ${color}, #1a1840 calc(var(--n) * ${share}%))`;
</script>

<ellipse cx="0" cy="1" rx="62" ry="3.500" fill="var(--foot)" opacity=".4" /><ellipse cx="70" cy="1" rx="22" ry="2.500" fill="var(--foot)" opacity=".4" />
<!-- The long house: the gable looks left, the front with its few windows looks at us. -->
<path d="M-46 0V-22L-34 -34L-22 -22V0Z" fill="var(--wall)" />
<path d="M-22 0V-22H34V0Z" fill="var(--stone)" />
<path d="M-34 -36L-20 -21H37L24 -36Z" fill={dim('#c77f5e', 66)} /><path d="M-34 -36L-48 -21L-45.500 -20L-34 -32.500L-22.500 -20L-20 -21Z" fill={dim('#a8644f', 66)} />
<!-- The lower wing and the chimney -->
<path d="M34 0V-13H54V0Z" fill="var(--stone)" /><path d="M34 0V-13H54V0Z" fill="var(--wall)" opacity=".35" /><path d="M34 -19L31 -12H57L51 -19Z" fill={dim('#bd7758', 66)} />
<path d="M12 -34V-43H18V-34Z" fill="var(--stone)" /><path d="M11 -43H19V-45H11Z" fill={dim('#a8644f', 66)} />
{#if snow > 0}<path d="M-34 -37.500L24 -37.500L36 -22.500H-20.500L-34 -35L-46.500 -21.500L-48.500 -22ZM34 -20H51L56 -13H32ZM10.500 -47.500H19.500V-44.500H10.500Z" fill="color-mix(in srgb, #fff, #7c86bd calc(var(--n) * 90%))" opacity={snow * 0.94} />{/if}
<path d="M-22 0V-22H-19V0Z" fill="var(--wall)" opacity=".4" />
<g fill={dim('#6a5a78', 60)}><path d="M-13 -16h5v7h-5ZM-1 -16h5v7h-5ZM22 -16h5v7h-5ZM9 0V-11Q12 -14 15 -11V0ZM42 -8h4v4h-4ZM-36.500 -21h4v5h-4Z" /></g>
<g fill="#ffd98a" style="opacity: calc((max(var(--n), {lamp.toFixed(2)}) - 0.3) * 1.5)"><path d="M-13 -16h5v7h-5ZM22 -16h5v7h-5Z" /></g>
<!-- The tree -->
<g>
  <path d="M69 0C70 -12 68 -18 64 -26M69.500 -14C72 -20 76 -23 79 -27" stroke={dim('#6b5448', 60)} stroke-width="3" fill="none" stroke-linecap="round" />
  <path d="M46 -34C42 -46 52 -56 61 -56C66 -66 82 -66 86 -56C96 -54 100 -42 94 -34C92 -26 82 -24 76 -26C68 -20 58 -22 56 -26C50 -26 46 -30 46 -34Z" fill="var(--tree)" />
  <path d="M66 -55C72 -62 82 -60 84 -53C93 -51 96 -42 90 -36C88 -44 80 -46 76 -44C76 -50 72 -55 66 -55Z" fill="var(--stone)" opacity=".3" />
</g>
