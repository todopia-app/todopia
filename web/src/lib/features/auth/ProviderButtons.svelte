<script lang="ts">
  import { onMount } from "svelte";
  import type { AuthClient, ProviderName } from "../../auth";
  import { providerName } from "../../commands";
  import { pageTouch, withTouch } from "../../stats";
  import { followLink, planOf } from "./routes";

  let {
    auth,
    beforeSignIn,
    source,
  }: {
    auth: AuthClient;
    beforeSignIn: (o?: { leavingPage?: boolean }) => Promise<void>;
    /** The sign-up screen's optional "how did you hear about us" line, sent with the OAuth start. */
    source?: string;
  } = $props();

  let providers = $state<ProviderName[]>([]);
  // The landing's plan (billing spec §5.5) rides the OAuth start; the server hands it back as `/app?plan=`.
  const plan = planOf(location.search);
  /** The start URL with the visit's attribution, kept by the server for the account this sign-in may create. */
  const startUrl = (p: ProviderName) => withTouch(auth.oauthStartUrl(p, "signin", { source, plan }), pageTouch());

  // Only enabled providers are listed; if the list cannot be loaded, email sign-in still works.
  onMount(async () => {
    const r = await auth.providers();
    if (r.ok) providers = r.value;
  });
</script>

{#if providers.length > 0}
  <div class="flex flex-col gap-2" data-testid="providers">
    <p class="text-center text-sm text-[color:var(--muted-foreground)]">or</p>
    {#each providers as p (p)}
      <!--
        A full-page navigation: the server answers with a redirect to the provider. A plain click
        first waits for a pending sign-out (its response would clear the new session cookie).
      -->
      <a
        href={startUrl(p)}
        onclick={(e) => followLink(e, () => void beforeSignIn({ leavingPage: true }).then(() => location.assign(startUrl(p))))}
        class="provider"
      >
        Continue with {providerName(p)}
      </a>
    {/each}
  </div>
{/if}

<style>
  /* Loam's outline button (components.css `ds-btn-outline`): a 32px pill (44px on a coarse pointer). */
  .provider {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    height: 2rem;
    padding: 0 var(--space-4);
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--card);
    color: var(--foreground);
    box-shadow: var(--shadow-2xs);
    font-size: var(--text-15);
    font-weight: 600;
    text-decoration: none;
    transition:
      background-color var(--transition-duration-fast) var(--ease-out),
      border-color var(--transition-duration-fast) var(--ease-out);
  }
  @media (hover: hover) and (pointer: fine) {
    .provider:hover {
      border-color: color-mix(in oklab, var(--foreground) 20%, transparent);
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .provider {
      height: 2.75rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .provider {
      transition: none;
    }
  }
</style>
