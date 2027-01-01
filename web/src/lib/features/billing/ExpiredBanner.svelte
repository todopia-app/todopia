<script lang="ts">
  import { t } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import type { Access } from "../../sync";
  import { Button } from "../../ui";
  import { endedLine, heldLine } from "./plan-text";

  // The banner at the top of the main view once a trial (or a plan) has ended (billing spec §5.4): the data is safe,
  // readable and exportable; [Choose a plan] opens the paywall, [Export] writes the JSON file. With edits held on this
  // device (the engine's `held`), one more line says they wait. The shell shows it only while editing is paused. A trial
  // says the trial has ended; any other plan (a lapsed Pro, a refunded Lifetime) that the access has.
  let { access, held, commands }: { access: Access; held: number; commands: Commands } = $props();

  const waiting = $derived(heldLine(held));
</script>

<div class="banner" role="region" aria-label={t("Plan")}>
  <div class="text">
    <p>{endedLine(access)}</p>
    {#if waiting}<p class="held" data-held={held}>{waiting}</p>{/if}
  </div>
  <div class="actions">
    <Button variant="primary" onclick={() => commands.run("billing.open")}>{t("Choose a plan")}</Button>
    <Button onclick={() => commands.run("data.export")}>{t("Export")}</Button>
  </div>
</div>

<style>
  .banner {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2) var(--space-4);
    padding: var(--space-2) var(--space-4);
    border-bottom: 1px solid color-mix(in oklch, var(--border) 50%, transparent);
    background: var(--muted);
    color: var(--foreground);
    font-size: var(--text-13);
  }
  .text {
    display: flex;
    flex: 1 1 20rem;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
  }
  p {
    margin: 0;
  }
  .held {
    color: var(--muted-foreground);
  }
  .actions {
    display: flex;
    flex: none;
    gap: var(--space-2);
  }
</style>
