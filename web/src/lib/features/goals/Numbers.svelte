<script lang="ts">
  import { t } from "../../core/i18n";
  import type { NumberCard } from "./page";

  // The goal page's three numbers (goals spec §6.2): `numberCards` words them; a strip at the foot of the hero card,
  // its columns parted by hairlines (stacked on a narrow screen).
  let { cards }: { cards: NumberCard[] } = $props();
</script>

<section class="numbers" aria-label={t("Numbers")}>
  {#each cards as c (c.label)}
    <div class="stat" data-number={c.label}>
      <p class="label">{c.label}</p>
      <p class="value">{c.value}</p>
      {#if c.hint}<p class="hint">{c.hint}</p>{/if}
    </div>
  {/each}
</section>

<style>
  .numbers {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1.5rem;
  }
  p {
    margin: 0;
  }
  .label {
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .value {
    margin-top: 0.25rem;
    font-size: var(--text-15);
    font-weight: 600;
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .hint {
    margin-top: 0.125rem;
    color: color-mix(in oklch, var(--muted-foreground) 75%, transparent);
    font-size: var(--text-12);
  }
  @media (max-width: 767px) {
    .numbers {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.875rem;
    }
  }
</style>
