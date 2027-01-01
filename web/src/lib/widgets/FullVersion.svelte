<script lang="ts">
  import { t } from "../core/i18n";
  import type { Commands } from "../commands";

  // The line in place of what only the full version has (ADR 0110), on an account at the Chill level: what it is, what the
  // upgrade costs now (the server's price, never a number of ours; none until it has loaded, or offline) and one link. It
  // stands where the person reached for the feature, and nowhere else. `paused` is for an account that connected
  // something while it had the full version: nothing was deleted. The host shows it while `billing.upgrade` is available.
  let { commands, what, paused = false }: { commands: Commands; what: "calendars" | "assistants" | "imports"; paused?: boolean } = $props();

  const WHAT = {
    calendars: t("Calendars from other apps are in the full version."),
    assistants: t("AI assistants are in the full version."),
    imports: t("Imports from other apps are in the full version."),
  };

  let price = $state<string>();
  $effect(() => {
    let gone = false;
    void import("../billing/api").then(async (m) => {
      const r = await m.createBillingApi().upgrade();
      if (!gone && r.ok && r.value.open) price = m.dollars(r.value.amount);
    });
    return () => (gone = true);
  });
</script>

<p class="full" data-full-version={what}>
  {WHAT[what]}
  {#if paused}{t("What you connected is paused, not deleted. It goes on when you upgrade.")}{/if}
  {#if price}{t("It costs {price} more, once.", { price })}{/if}
  <button type="button" onclick={() => commands.run("billing.upgrade")}>{t("Upgrade")}</button>
</p>

<style>
  .full {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
    line-height: 1.45;
  }
  button {
    padding: 0;
    border: 0;
    background: none;
    color: var(--foreground);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: var(--cursor-hand, pointer);
  }
</style>
