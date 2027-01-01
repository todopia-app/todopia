<script lang="ts">
  import { untrack } from "svelte";
  import { providePlanner } from "../../life/planner.svelte";
  import { provideLook } from "./look.svelte";
  import type { LifeSession } from "./session.svelte";
  import QuickAdd from "./ui/QuickAdd.svelte";
  import Timer from "./ui/Timer.svelte";
  import Toasts from "./ui/Toasts.svelte";
  import "./ui/ui.css";

  // What outlives a page: a running timer goes on over the calendar, a toast still offers its Undo, quick add opens anywhere.
  // So do the two forms of the money that ⌘K knows: a chunk of their own, since the page has them too.
  interface Props {
    session: LifeSession;
    theme: string;
    open: "jot" | "account" | "transfer" | null;
    /** What was typed for quick add while this was loading. */
    typed?: string;
    onclose: () => void;
    /** An account was added: now its page is worth seeing. */
    onaccount: () => void;
  }
  let { session, theme, open, typed = "", onclose, onaccount }: Props = $props();

  providePlanner(untrack(() => session.planner));
  const look = provideLook(() => theme);
</script>

<div class="pp" data-scheme={look.scheme}>
  {#if open === "jot"}<QuickAdd initial={typed} {onclose} />{/if}
  {#if open === "account" || open === "transfer"}
    {#await import("./pages/money/MoneyForm.svelte") then { default: MoneyForm }}<MoneyForm form={open} {onclose} ondone={open === "account" ? onaccount : undefined} />{/await}
  {/if}
  <Timer />
  <Toasts />
</div>
