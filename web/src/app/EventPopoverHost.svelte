<script lang="ts">
  import type { SyncEngine } from "../lib/sync";
  import { loadEventPopover } from "../lib/features/calendar/event-popover-chunk";
  import type { EventPort } from "./event-port.svelte";

  // The `openEvent` port's host (spec 2026-11-27 §5.4, ADR 0045): the event popover (a lazy chunk, loaded on the first
  // open) anchored to the event's card or bar button (`[data-event-id] > button`, the calendar renders it). It closes
  // on the popover's `onclose` (`Esc`, a press outside), when its event leaves the device (a sync purged it, its
  // calendar was disconnected) and when the anchor is gone at the open (nothing to anchor to: nothing opens).
  let { engine, events, zone, hour12 }: { engine: SyncEngine; events: EventPort; zone: string; hour12: boolean } = $props();

  let Popover = $state<typeof import("../lib/features/calendar/EventPopover.svelte").default>();
  const request = $derived(events.current);
  const anchor = $derived.by(() => {
    if (!request) return null;
    return document.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(request.id)}"] > button`);
  });
  $effect(() => {
    if (!request || Popover) return;
    // A failed load (offline) ends the request; the next open tries again (the loader keeps no failed import).
    loadEventPopover().then(
      (m) => (Popover ??= m.default),
      () => events.close(),
    );
  });
  $effect(() => {
    if (request && (anchor === null || engine.externalEvent(request.id) === undefined)) events.close();
  });
</script>

{#if Popover && request && anchor}
  {#key request}
    <Popover {engine} eventId={request.id} {anchor} {zone} {hour12} onclose={() => events.close()} />
  {/key}
{/if}
