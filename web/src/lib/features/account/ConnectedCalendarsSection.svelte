<script lang="ts">
  import type { Commands } from "../../commands";
  import type { SyncEngine } from "../../sync";
  import ExternalCalendarList from "../../widgets/ExternalCalendarList.svelte";

  // Settings → Connected calendars (spec 2026-11-27 §5.2, ADR 0045), a lazy section: the Calendars window's rows in
  // their full form — each account's last successful sync ("Updated 2 min ago") and its Disconnect… — and the connect
  // offer.
  let { engine, commands }: { engine: SyncEngine; commands: Commands } = $props();
</script>

<section class="section" aria-labelledby="settings-calendars">
  <h4 id="settings-calendars" class="heading">Connected calendars</h4>
  <p class="note">Your Google calendars' events show beside your tasks, read-only. Changes stay in Google Calendar.</p>
  <ExternalCalendarList {engine} {commands} />
</section>

<style>
  .section {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .heading {
    margin: 0;
    font-size: var(--text-15);
    font-weight: var(--weight-title);
  }
  .note {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-15);
  }
</style>
