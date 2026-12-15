<script lang="ts">
  import type { NumberCard } from "./page";

  // The goal page's three numbers (goals spec §6.2): `numberCards` words them; a strip at the foot of the hero card,
  // its columns parted by hairlines (stacked on a narrow screen).
  let { cards }: { cards: NumberCard[] } = $props();
</script>

<section class="numbers" aria-label="Numbers">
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
    margin-top: 1rem;
  }
  .stat {
    padding: 0.25rem 1.25rem;
  }
  .stat:first-child {
    padding-left: 0;
  }
  .stat + .stat {
    border-left: 1px solid color-mix(in oklch, var(--border) 42%, transparent);
  }
  p {
    margin: 0;
  }
  .label {
    color: color-mix(in oklch, var(--muted-foreground) 78%, transparent);
    font-size: var(--text-11);
    font-weight: 500;
  }
  .hint {
    margin-top: 2px;
    color: color-mix(in oklch, var(--muted-foreground) 68%, transparent);
    font-size: var(--text-12);
  }
  .value {
    margin-top: 0.25rem;
    font-size: 1.125rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  @media (max-width: 767px) {
    .numbers {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.75rem;
    }
    .stat {
      padding: 0;
    }
    .stat + .stat {
      padding-top: 0.75rem;
      border-left: 0;
      border-top: 1px solid color-mix(in oklch, var(--border) 42%, transparent);
    }
  }
</style>
