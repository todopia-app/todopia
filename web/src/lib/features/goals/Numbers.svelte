<script lang="ts">
  import type { NumberCard } from "./page";

  // The goal page's three numbers (goals spec §6.2): `numberCards` words them; supports standalone cards, an inline
  // hairline-divided strip, or a compact inspector rail.
  let { cards, variant = "card" }: { cards: NumberCard[]; variant?: "card" | "strip" | "editorial" | "rail" } = $props();
</script>

<section class="numbers" data-variant={variant} aria-label="Numbers">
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
  /* Inline telemetry strip inside the unified Hero Stage card */
  .numbers[data-variant="strip"] {
    gap: 0;
    border-top: 1px solid var(--border);
  }
  .numbers[data-variant="strip"] .stat {
    padding: 0.875rem 1.25rem;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
  }
  .numbers[data-variant="strip"] .stat + .stat {
    border-left: 1px solid var(--border);
  }
  .numbers[data-variant="strip"] .value {
    font-size: 20px;
  }
  /* Open editorial hairline bar directly on --background */
  .numbers[data-variant="editorial"] {
    gap: 0;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
  }
  .numbers[data-variant="editorial"] .stat {
    padding: 0.875rem 1.25rem;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
  }
  .numbers[data-variant="editorial"] .stat:first-child {
    padding-left: 0.25rem;
  }
  .numbers[data-variant="editorial"] .stat + .stat {
    border-left: 1px solid var(--border);
  }
  .numbers[data-variant="editorial"] .value {
    font-size: 21px;
  }
  /* Compact vertical inspector rail for Workspace layout */
  .numbers[data-variant="rail"] {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }
  .numbers[data-variant="rail"] .stat {
    padding: 0.75rem 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
  }
  .numbers[data-variant="rail"] .stat:first-child {
    padding-top: 0.25rem;
  }
  .numbers[data-variant="rail"] .stat:last-child {
    padding-bottom: 0.25rem;
  }
  .numbers[data-variant="rail"] .stat + .stat {
    border-top: 1px solid var(--border);
  }
  .numbers[data-variant="rail"] .value {
    font-size: 20px;
  }
  p {
    margin: 0;
  }
  .label,
  .hint {
    color: var(--muted-foreground);
    font-size: 12.5px;
  }
  .value {
    margin-top: 3px;
    font-size: 24px;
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
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .numbers[data-variant="strip"],
    .numbers[data-variant="editorial"] {
      grid-template-columns: minmax(0, 1fr);
    }
    .numbers[data-variant="strip"] .stat + .stat,
    .numbers[data-variant="editorial"] .stat + .stat {
      border-left: 0;
      border-top: 1px solid var(--border);
    }
    .numbers[data-variant="editorial"] .stat {
      padding-inline: 0.25rem;
    }
  }
</style>
