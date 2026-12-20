<script lang="ts">
  import { untrack } from "svelte";
  import type { SyncEngine } from "../../lib/sync";
  import Shell from "../Shell.svelte";
  import { createDemoAccount, createDemoAuth } from "./account";
  import type { DemoScene } from "./scenes";
  import { createDemoStorage } from "./storage";
  import { demoOpenOn } from "./view";

  // The live demo (ADR 0042): the normal shell on a local engine, with no device storage. Its calendar is as wide as
  // the frame it opens in allows (owner 2026-11-26), from the week's Monday; a scene says which day it opens on.
  let { engine, scene }: { engine: SyncEngine; scene?: DemoScene } = $props();
  const staged = untrack(() => scene);
  const account = createDemoAccount(untrack(() => engine), staged !== undefined);
  const auth = createDemoAuth();
  const width = window.innerWidth;
  const storage = createDemoStorage(width, staged?.days, staged?.lists);
  const openOn = (today: number, days: number) => (staged ? today + staged.from : demoOpenOn(today, days, width));
</script>

<Shell {account} {auth} {storage} calendarOpenOn={openOn} demo scene={staged?.shell} />
