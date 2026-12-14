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

  // Only enabled providers are listed; if the list cannot be loaded, email sign-in still works. Google leads (the
  // screen's one filled button); the others follow in the server's order as quiet outline buttons.
  onMount(async () => {
    const r = await auth.providers();
    if (r.ok) providers = [...r.value].sort((a, b) => Number(b === "google") - Number(a === "google"));
  });
</script>

{#if providers.length > 0}
  <div class="flex flex-col gap-3" data-testid="providers">
    {#each providers as p (p)}
      <!--
        A full-page navigation: the server answers with a redirect to the provider. A plain click
        first waits for a pending sign-out (its response would clear the new session cookie).
      -->
      <a
        href={startUrl(p)}
        onclick={(e) => followLink(e, () => void beforeSignIn({ leavingPage: true }).then(() => location.assign(startUrl(p))))}
        class="provider"
        class:quiet={p !== "google"}
        data-provider={p}
      >
        {#if p === "google"}
          <!-- Google's "G" in its four brand colours (Google's sign-in branding guidelines). -->
          <svg class="logo" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
            <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
            <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
            <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
          </svg>
        {:else if p === "github"}
          <!-- GitHub's mark in the text colour (GitHub's logo guidelines: one colour, never altered). -->
          <svg class="logo" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="currentColor"
              d="M12 .3a12 12 0 0 0-3.8 23.38c.6.12.83-.26.83-.57L9 21.07c-3.34.72-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.08-.74.09-.73.09-.73 1.2.09 1.83 1.24 1.83 1.24 1.07 1.83 2.81 1.3 3.5 1 .1-.78.42-1.31.76-1.61-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.14-.3-.54-1.52.1-3.18 0 0 1-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.28-1.55 3.29-1.23 3.29-1.23.64 1.66.24 2.88.12 3.18a4.65 4.65 0 0 1 1.23 3.22c0 4.61-2.8 5.63-5.48 5.92.42.36.81 1.1.81 2.22l-.01 3.29c0 .31.2.69.82.57A12 12 0 0 0 12 .3"
            />
          </svg>
        {/if}
        Continue with {providerName(p)}
      </a>
    {/each}
    <p class="divider">or</p>
  </div>
{/if}

<style>
  /* Google, the fastest way in, so the screen's first and largest control: a 48px pill in Google's light button
     colours (white, near-black text) on every theme, the logo at its left of the label. */
  .provider {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    box-sizing: border-box;
    height: 3rem;
    padding: 0 var(--space-5);
    border: 1px solid #dadce0;
    border-radius: var(--radius-control);
    background: #fff;
    color: #1f1f1f;
    box-shadow: var(--shadow-sm);
    font-size: var(--text-16);
    font-weight: 600;
    text-decoration: none;
    transition:
      background-color var(--transition-duration-fast) var(--ease-out),
      box-shadow var(--transition-duration-fast) var(--ease-out);
  }
  /* Every other provider: an outline button in the theme's own colours, so Google stays the one filled control. */
  .provider.quiet {
    border-color: var(--border);
    background: transparent;
    color: var(--foreground);
    box-shadow: none;
    font-weight: 500;
  }
  .logo {
    flex: none;
    width: 1.25rem;
    height: 1.25rem;
  }
  @media (hover: hover) and (pointer: fine) {
    .provider:hover {
      background: #f8f9fa;
      box-shadow: var(--shadow-md);
    }
    .provider.quiet:hover {
      background: var(--accent);
      box-shadow: none;
    }
  }
  /* "or" between two hairlines: the email form below is the other way in. */
  .divider {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin: var(--space-1) 0 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .divider::before,
  .divider::after {
    content: "";
    flex: 1;
    height: 1px;
    background: var(--border);
  }
  @media (prefers-reduced-motion: reduce) {
    .provider {
      transition: none;
    }
  }
</style>
