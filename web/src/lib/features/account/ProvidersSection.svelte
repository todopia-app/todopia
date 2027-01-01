<script lang="ts">
  import { t } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import { Button } from "../../ui";
  import type { ProviderRow } from "./settings";

  // The Sign-in methods section (spec M1c §5.3): one row per provider. Both buttons are commands
  // (`account.link` leaves the page for the provider, `account.unlink` confirms first); the screen
  // reloads `Me` once an unlink is done.
  let {
    commands,
    rows,
    onunlinked,
  }: { commands: Commands; rows: ProviderRow[]; onunlinked: () => void } = $props();

  let busy = $state<string>();

  async function unlink(row: ProviderRow) {
    if (busy) return;
    busy = row.provider;
    const r = commands.run("account.unlink", { provider: row.provider });
    if (typeof r !== "string" && (await r).ok) onunlinked();
    busy = undefined;
  }
</script>

<ul class="rows">
  {#each rows as row (row.provider)}
    <li class="row">
      <span class="name">{row.name}</span>
      {#if row.linked}
        <span class="state">{t("Linked")} ·</span>
        <Button variant="ghost" disabled={busy !== undefined} onclick={() => unlink(row)}>{t("Unlink")}</Button>
      {:else}
        <Button disabled={busy !== undefined} onclick={() => commands.run("account.link", { provider: row.provider })}>
          {t("Link")}
        </Button>
      {/if}
    </li>
  {/each}
</ul>

<style>
  .rows {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 2.75rem;
    padding: var(--space-2) 0;
    box-sizing: border-box;
  }
  .row + .row {
    border-top: 1px solid var(--background);
  }
  .name {
    flex: 1;
    font-size: var(--text-13);
    font-weight: 500;
  }
  .state {
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
</style>
