<script lang="ts">
  import type { NumberCard } from "./page";

  // The goal page's three numbers (goals spec §6.2): `numberCards` words them; three columns, two on a narrow screen.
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
    gap: var(--space-3);
  }
  .stat {
    padding: var(--space-4) var(--space-4);
    border-radius: var(--radius-card);
    background: var(--card);
    box-shadow: var(--shadow);
  }
  p {
    margin: 0;
  }
  .label,
  .hint {
    color: var(--muted-foreground);
    font-size: 13px;
  }
  .value {
    margin-top: var(--space-1);
    font-size: 24px;
    font-weight: 650;
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .hint {
    margin-top: 2px;
  }
  @media (max-width: 767px) {
    .numbers {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
