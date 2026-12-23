<script lang="ts" module>
  import { createLazyChunk } from "../../core/lazy";

  const chunk = createLazyChunk(() => import("./LifetimeOffer.svelte"));
</script>

<script lang="ts">
  import type { Commands } from "../../commands";
  import type { SyncEngine } from "../../sync";

  // The Lifetime offer's host, in the bar's chunk: the offer is a chunk of its own, fetched only for an account that has not
  // seen it, so the bar every trial loads each time stays small. A chunk that cannot load shows nothing; the next visit retries.
  let { engine, commands, userId, due, blocked }: { engine: SyncEngine; commands: Commands; userId: string; due: boolean; blocked: boolean } = $props();

  let Offer = $state(chunk.loaded()?.default);
  $effect(() => {
    if (Offer || engine.settingsOf(userId)?.lifetimeOfferSeen !== false) return;
    chunk.load().then(
      (m) => (Offer = m.default),
      (error: unknown) => console.warn("billing: the offer's chunk did not load", error),
    );
  });
</script>

{#if Offer}
  <Offer {engine} {commands} {userId} {due} {blocked} />
{/if}
