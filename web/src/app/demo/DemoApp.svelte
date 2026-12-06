<script lang="ts">
  import { untrack } from "svelte";
  import type { SyncEngine } from "../../lib/sync";
  import Shell from "../Shell.svelte";
  import { createDemoAccount, createDemoAuth } from "./account";
  import { createDemoStorage } from "./storage";
  import { demoOpenOn } from "./view";

  // The live demo (ADR 0042): the normal shell on a local engine, with no device storage. Its calendar is as wide as
  // the frame it opens in allows (owner 2026-11-26), from the week's Monday.
  let { engine }: { engine: SyncEngine } = $props();
  const account = createDemoAccount(untrack(() => engine));
  const auth = createDemoAuth();
  const width = window.innerWidth;
  const storage = createDemoStorage(width);
  const openOn = (today: number, days: number) => demoOpenOn(today, days, width);
</script>

<Shell {account} {auth} {storage} calendarOpenOn={openOn} demo />
