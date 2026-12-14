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
    border-top: 1px solid var(--border);
  }
  .stat {
    padding: 0.875rem 1.25rem;
  }
  .stat + .stat {
    border-left: 1px solid var(--border);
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
    margin-top: 3px;
    font-size: 20px;
    font-weight: 650;
    letter-spacing: -0.015em;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .hint {
    margin-top: 2px;
  }
  @media (max-width: 767px) {
    .numbers {
      grid-template-columns: minmax(0, 1fr);
    }
    .stat + .stat {
      border-left: 0;
      border-top: 1px solid var(--border);
    }
  }
</style>
