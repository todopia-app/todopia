<script lang="ts" module>
  import { createLazyChunk } from "../../core/lazy";

  const chunk = createLazyChunk(() => import("./index"));
</script>

<script lang="ts">
  import { t } from "../../core/i18n";
  import type { CheckoutPlan, Commands } from "../../commands";
  import type { Access } from "../../sync";

  // The paywall's host, in the bar's chunk so the shell carries none of it (billing spec §5.4): the paywall's own chunk
  // (`index.ts`) loads when it opens; a chunk that cannot load calls `onfail` with the words to say (the shell shows them
  // and closes the overlay).
  let {
    commands,
    access,
    plan,
    dark,
    onclose,
    onfail,
  }: {
    commands: Commands;
    access: { readonly current: Access };
    plan?: CheckoutPlan;
    dark: boolean;
    onclose: () => void;
    onfail: (message: string) => void;
  } = $props();

  let Paywall = $state(chunk.loaded()?.Paywall);
  $effect(() => {
    if (Paywall) return;
    chunk.load().then(
      (m) => (Paywall = m.Paywall),
      (error: unknown) => {
        console.warn("billing: the paywall's chunk did not load", error);
        onfail(t("Couldn't open the plans. Check your connection and try again."));
      },
    );
  });
</script>

{#if Paywall}
  <Paywall {commands} {access} {plan} {dark} {onclose} />
{/if}
