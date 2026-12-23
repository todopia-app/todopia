<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { createBillingApi, type BillingApi, type Offer } from "../../billing/api";
  import type { Commands } from "../../commands";
  import { ScheduleKind } from "../../core/pb/todopia/sync/v1/entities_pb";
  import type { SyncEngine } from "../../sync";
  import { Button } from "../../ui";
  import { markOfferSeen, offerSeen } from "./offer-seen";
  import { money } from "./plan-text";

  // The Lifetime offer after the first success (owner 2026-12-23): one small card, once per account, when a trial account
  // puts its first task on the calendar (seen here, in the store's changes) or finishes its first import (`due`, by
  // `billing.offer`). It waits for a calm moment: nothing open, no pointer down. It takes neither the focus nor a key, and counts
  // as shown the moment it shows, so a reload does not bring it back. The price and the number left are the server's; without
  // them, or with the ladder closed, nothing shows. The shell mounts it for a trial that can edit only.
  let {
    engine,
    commands,
    userId,
    storage,
    due = false,
    blocked = false,
    api = createBillingApi(),
    calmMs = 800,
  }: {
    engine: Pick<SyncEngine, "tasks" | "status" | "onChange">;
    commands: Commands;
    userId: string;
    storage: Storage | null;
    /** The first import has finished. */
    due?: boolean;
    /** An overlay, an editor or another screen is up: the card waits, and steps aside when it was there already. */
    blocked?: boolean;
    api?: BillingApi;
    /** How often it looks for a calm moment. */
    calmMs?: number;
  } = $props();

  /** What is open over the planner without the shell knowing: dialogs, popovers, menus. */
  const OPEN = '[aria-modal="true"], [role="dialog"], [role="menu"], [role="listbox"]';

  let placed = $state(false);
  let offer = $state.raw<Offer["lifetime"]>();
  let phase = $state<"waiting" | "shown" | "gone">(untrack(() => offerSeen(storage, userId)) ? "gone" : "waiting");
  let pressed = false;
  let stop: (() => void) | undefined;
  onDestroy(() => stop?.());

  const scheduled = (id: string) => {
    const kind = engine.tasks.get(id)?.scheduleKind;
    return kind === ScheduleKind.TIMED || kind === ScheduleKind.ALL_DAY;
  };

  // The first task on the calendar: counted from the first catch-up, so another device's plan arriving is not a first.
  // An account that has one already (a trashed one too) had its moment; one scan, then only what changes.
  let watched = false;
  $effect(() => {
    if (watched || phase !== "waiting" || engine.status !== "synced") return;
    watched = true;
    untrack(() => {
      for (const id of engine.tasks.keys()) if (scheduled(id)) return;
      stop = engine.onChange((batch) => {
        if (!batch.task.some(scheduled)) return;
        placed = true;
        stop?.();
      });
    });
  });

  const wanted = $derived(phase === "waiting" && (placed || due));

  async function load() {
    if (!wanted || offer) return;
    const r = await api.offer();
    if (r.ok && r.value.lifetime.open && r.value.lifetime.left > 0) offer = r.value.lifetime;
  }
  $effect(() => {
    if (wanted) untrack(() => void load());
  });

  $effect(() => {
    if (!wanted || !offer || blocked) return;
    const timer = setInterval(() => {
      if (pressed || document.querySelector(OPEN)) return;
      // Another tab may have shown it meanwhile.
      phase = !offerSeen(storage, userId) && markOfferSeen(storage, userId) ? "shown" : "gone";
    }, calmMs);
    return () => clearInterval(timer);
  });

  function see() {
    phase = "gone";
    commands.run("billing.open");
  }
</script>

<svelte:window
  onpointerdowncapture={() => (pressed = true)}
  onpointerupcapture={() => (pressed = false)}
  onpointercancelcapture={() => (pressed = false)}
  ononline={load}
/>

<div class="host" aria-live="polite">
  {#if phase === "shown" && offer && !blocked}
    <section class="offer" aria-label="Lifetime offer" data-lifetime-offer>
      <p class="title">Keep todopia for good</p>
      <p class="line">Lifetime is one payment of {money(offer.price)}. {offer.left} left at this price.</p>
      <div class="actions">
        <Button variant="primary" onclick={see}>See Lifetime</Button>
        <Button variant="ghost" onclick={() => (phase = "gone")}>No thanks</Button>
      </div>
    </section>
  {/if}
</div>

<style>
  /* The calendar's lower left corner, under every dialog, popover and toast; the whole width on a phone. Placed from the
     visible height as the shell is, not from `bottom`: a phone whose page is wider than its screen has a taller one. */
  .host {
    position: fixed;
    z-index: calc(var(--z-popover) - 1);
    top: calc(100dvh - var(--space-4) - env(safe-area-inset-bottom, 0px));
    left: var(--space-4);
    max-width: calc(100vw - 2 * var(--space-4));
    translate: 0 -100%;
  }
  .offer {
    box-sizing: border-box;
    width: 22.5rem;
    max-width: 100%;
    padding: var(--space-4);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--popover);
    color: var(--popover-foreground);
    box-shadow: var(--shadow-lg);
    font-size: var(--text-13);
  }
  p {
    margin: 0;
  }
  .title {
    font-size: var(--text-14);
    font-weight: 600;
  }
  .line {
    margin-top: var(--space-1);
    color: var(--muted-foreground);
    font-variant-numeric: tabular-nums;
  }
  .actions {
    display: flex;
    gap: var(--space-2);
    margin-top: var(--space-3);
  }
  @media (max-width: 767px) {
    .host {
      width: 100%;
    }
    .offer {
      width: 100%;
    }
  }
</style>
