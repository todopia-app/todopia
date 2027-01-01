<script lang="ts">
  import { untrack } from "svelte";
  import { t, tn } from "../../core/i18n";
  import { createBillingApi, type BillingApi, type Offer } from "../../billing/api";
  import type { Commands } from "../../commands";
  import type { SyncEngine } from "../../sync";
  import { Button } from "../../ui";
  import { cameBack } from "./offer-rule";
  import { money } from "./purchase";

  // The Lifetime offer (owner 2026-12-23): one small card, once per account, when a trial account comes back on a later day
  // (`offer-rule.ts`) or its first import has finished (`due`, by `billing.offer`). It waits for a calm moment: nothing open,
  // no pointer down, no field being typed in. It takes neither the focus nor a key, and counts as shown the moment it shows
  // (`billing.offerShown`, synced), so neither a reload nor another device brings it back. The price and the number left are
  // the server's; without them, offline, or with the ladder closed, nothing shows. `OfferHost` loads it.
  let {
    engine,
    commands,
    userId,
    due = false,
    blocked = false,
    api = createBillingApi(),
    calmMs = 800,
  }: {
    engine: Pick<SyncEngine, "tasks" | "status" | "settingsOf">;
    commands: Commands;
    userId: string;
    /** The first import has just finished. */
    due?: boolean;
    /** An overlay, an editor or another screen is up: the card waits, and steps aside when it was there already. */
    blocked?: boolean;
    api?: BillingApi;
    /** How often it looks for a calm moment. */
    calmMs?: number;
  } = $props();

  /** What is open over the planner without the shell knowing: dialogs, popovers, menus, a field being typed in. */
  const BUSY = '[aria-modal="true"], [role="dialog"], [role="menu"], [role="listbox"], :read-write:focus';

  let offer = $state.raw<Offer["lifetime"]>();
  let phase = $state<"waiting" | "shown" | "gone">("waiting");
  let pressed = false;
  // The time of the last visit: a tab left open sees the new day when the person returns to it, not at midnight.
  let nowMs = $state(Date.now());
  const visit = () => (nowMs = Date.now());

  // Only once caught up: until then the row may not know what another device has shown.
  const row = $derived(phase === "waiting" && engine.status === "synced" ? engine.settingsOf(userId) : undefined);
  const wanted = $derived(row !== undefined && !row.lifetimeOfferSeen && (due || cameBack(row, engine.tasks.values(), nowMs)));

  $effect(() => {
    void nowMs; // a failed answer is asked for again at the next visit
    if (!wanted || untrack(() => offer)) return;
    void api.offer().then((r) => {
      if (r.ok && r.value.lifetime.open && r.value.lifetime.left > 0) offer = r.value.lifetime;
    });
  });

  $effect(() => {
    if (!wanted || !offer || blocked) return;
    const timer = setInterval(() => {
      if (pressed || document.hidden || document.querySelector(BUSY)) return;
      phase = commands.run("billing.offerShown") === "ran" ? "shown" : "gone";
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
  onfocus={visit}
/>
<svelte:document onvisibilitychange={visit} />

<div class="host" aria-live="polite">
  {#if phase === "shown" && offer && !blocked}
    <section class="offer" aria-label={t("Lifetime offer")} data-lifetime-offer>
      <p class="title">{t("Keep todopia for good")}</p>
      <p class="line">{tn(offer.left, "Lifetime is one payment of {money}. {n} left at this price.", "Lifetime is one payment of {money}. {n} left at this price.", { money: money(offer.price) })}</p>
      <div class="actions">
        <span class="see"><Button variant="primary" onclick={see}>{t("See Lifetime")}</Button></span>
        <Button variant="ghost" onclick={() => (phase = "gone")}>{t("No thanks")}</Button>
      </div>
    </section>
  {/if}
</div>

<style>
  /* The calendar's lower left corner, under every dialog, popover and toast; the whole width on a phone. Placed from the
     visible height as the shell is, not from `bottom`: a phone whose page is wider than its screen has a taller one.
     `--foot`: what the shell keeps at its foot (a phone's strip of lists). */
  .host {
    position: fixed;
    z-index: calc(var(--z-popover) - 1);
    top: calc(100dvh - var(--foot, 0px) - var(--space-4) - env(safe-area-inset-bottom, 0px));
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
  /* The trial chip's green (`TrialChip`), on `ui`'s Button. */
  .see :global(.btn) {
    background: var(--pro);
    color: var(--pro-foreground);
  }
  @media (hover: hover) and (pointer: fine) {
    .see :global(.btn:hover:not(:disabled)) {
      background: var(--pro);
      filter: brightness(1.07);
    }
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
