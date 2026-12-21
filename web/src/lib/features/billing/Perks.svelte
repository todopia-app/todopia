<script lang="ts">
  import { Icon } from "../../ui";

  // What every plan gives (billing spec §5.4), a compact two-column checklist (one column on a phone): the paywall's
  // and Settings → Plan's. Only what ships, as the landing's list (owner 2026-12-09): the backups are the nightly ones
  // (30 days), and the store apps are included as they ship (Android in closed testing, iOS after it).
  // `soon` false leaves out the apps still to ship (the paywall: only what a buyer gets today).
  let { label, soon = true }: { label: string; soon?: boolean } = $props();

  const NOW = ["Sync on every device", "Push reminders", "Google Calendar", "Photo covers", "Nightly backups"];
  const PERKS = $derived(soon ? [...NOW, "Android and iOS apps as they ship"] : NOW);
</script>

<ul class="perks" aria-label={label}>
  {#each PERKS as perk (perk)}<li><span class="tick"><Icon name="check" size={16} /></span>{perk}</li>{/each}
</ul>

<style>
  .perks {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2) var(--space-4);
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--text-13);
  }
  @media (max-width: 400px) {
    .perks {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }
  .tick {
    display: inline-flex;
    flex: none;
    color: var(--primary);
  }
</style>
