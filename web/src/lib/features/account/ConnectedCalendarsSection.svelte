<script lang="ts">
  import { t } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import type { SyncEngine } from "../../sync";
  import ExternalCalendarList from "../../widgets/ExternalCalendarList.svelte";

  // Settings → Connected calendars (spec 2026-11-27 §5.2, ADR 0045), a lazy section: the Calendars window's rows in
  // their full form — each account's last successful sync ("Updated 2 min ago") and its Disconnect… — and the connect
  // offer.
  let { engine, commands }: { engine: SyncEngine; commands: Commands } = $props();
</script>

<section class="section" aria-labelledby="settings-calendars">
  <h4 id="settings-calendars" class="sr-only">{t("Connected calendars")}</h4>
  <p class="note">{t("Your calendars' events show beside your tasks, read-only. Todopia never changes them.")}</p>
  <ExternalCalendarList {engine} {commands} />
</section>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .section {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .note {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
    line-height: 1.45;
  }
</style>
