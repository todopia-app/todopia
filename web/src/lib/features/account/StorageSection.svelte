<script lang="ts">
  import { onMount } from "svelte";
  import { blobUsage } from "../../blob/client";
  import { formatSize, usage } from "../../model/attachment";
  import type { SyncEngine } from "../../sync";

  // The Storage section of the settings screen (M5d spec §8.6, A38): how much of the quota the files
  // use. The local estimate (A6) shows at once, marked "about"; when the server answers
  // `GET /api/attachments/usage` its exact figures replace it (and its quota: the owner's account has
  // a larger one). Offline or on any failure the estimate stays, against the account's cached quota.
  // Settings never wait for the network (invariant 1).
  let { engine, quota }: { engine: SyncEngine; quota: number } = $props();

  let server = $state<{ used: number; quota: number }>();
  // One clock reading for the estimate's one-day window (A6): the screen is not a clock.
  const now = Date.now();
  const used = $derived(server ? server.used : usage(engine, now));
  const total = $derived(server ? server.quota : quota);
  const text = $derived(`${server ? "" : "about "}${formatSize(used)}${total > 0 ? ` of ${formatSize(total)}` : ""} used`);
  const percent = $derived(total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0);

  onMount(() => {
    let live = true;
    void blobUsage().then((r) => {
      if (live && r.ok) server = r.value;
    });
    return () => (live = false);
  });
  import Group from "./Group.svelte";
  import Row from "./Row.svelte";
</script>

<Group label="Storage">
  <Row label="Attachments" hint={text} stack={total > 0}>
    {#if total > 0}
      <div class="bar" role="progressbar" aria-label="Storage used" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}>
        {#if used > 0}<div class="fill" style:width="{percent}%"></div>{/if}
      </div>
    {/if}
  </Row>
</Group>

<style>
  /* A track that reads on the card in both themes; a used quota always shows a sliver, never an empty track. */
  .bar {
    height: 6px;
    overflow: hidden;
    border-radius: var(--radius-control);
    background: var(--accent);
  }
  .fill {
    height: 100%;
    min-width: 6px;
    border-radius: var(--radius-control);
    background: var(--primary);
  }
</style>
