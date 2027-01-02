<script lang="ts">
  import type { Component } from "svelte";
  import "../src/lib/features/life/ui/ui.css";
  import "../src/lib/features/life/art/art.css";
  import "../src/lib/features/life/today/today.css";
  import "../src/lib/features/life/planner.css";
  import "../src/lib/features/life/touch.css";
  import { provideGo, provideRead, type Go, type Read } from "../src/lib/features/life/go";
  import { provideLook } from "../src/lib/features/life/look.svelte";
  import Toasts from "../src/lib/features/life/ui/Toasts.svelte";
  import { providePlanner, type Planner } from "../src/lib/life/planner.svelte";

  // One piece of the life pages with everything it finds in its context (`life-harness.ts`). `given` are the piece's props: a test changes them with `rerender({ given })`.
  let { planner, piece: Piece, given, go, read = () => {}, isPage, theme }: { planner: Planner; piece: Component; given: object; go: Go; read?: Read; isPage: boolean; theme: string } = $props();
  // svelte-ignore state_referenced_locally
  providePlanner(planner);
  // svelte-ignore state_referenced_locally
  provideGo(go);
  // svelte-ignore state_referenced_locally
  provideRead(read);
  provideLook(() => theme);
</script>

{#if isPage}
  <main class="pp app" data-scheme="light">
    <div class="page"><Piece {...given} /></div>
  </main>
  <div class="pp" data-scheme="light"><Toasts /></div>
{:else}
  <div class="pp" data-scheme="light">
    <Piece {...given} />
    <Toasts />
  </div>
{/if}
