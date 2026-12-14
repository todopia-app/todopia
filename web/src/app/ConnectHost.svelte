<script lang="ts">
  import ConsentPage from "../lib/features/assistants/ConsentPage.svelte";

  // The consent route's host (AI assistants spec §1.2, §6): `Shell` renders it while the route is
  // `{name: "connect", request}`. A lazy chunk of its own, `assets/connect-[hash].js` with the consent page
  // (`vite.config.ts`, `.size-limit.json` "connect"), imported by `Shell` when the route opens: never in the shell
  // (`scripts/check-entry.mjs` `connectSources`) nor in the dialog hosts' chunk, which every session preloads. Another
  // request (Back between two of them) is another page: it loads its own request and starts with the switch on again.
  let { request, onclose }: { request: string; onclose: () => void } = $props();
</script>

{#key request}
  <ConsentPage {request} {onclose} />
{/key}
