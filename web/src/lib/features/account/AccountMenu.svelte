<script lang="ts">
  import type { Commands } from "../../commands";
  import { CommandMenu } from "../../widgets";
  import { Avatar, ICONS } from "../../ui";

  // The avatar button of the top bar (spec M1c §4.3): a menu with the account's card (its avatar, the email's name and
  // the email; owner 2026-11-30), the plan under it (billing UI polish: its words, mark and icon from the billing bar's
  // chunk, so none with billing off or in the demo; it opens Settings → Plan), the theme window and the settings screen
  // (both left the top bar for this menu, quiet UI 2026-12-13) and, under a hairline, the two sign-outs. Every item is a
  // command.
  let { email, commands, plan }: { email: string; commands: Commands; plan?: { label: string; mark?: string; icon: string } } = $props();

  // Feather's log-out and monitor (only this menu draws them: kept out of the shell's icon table).
  const LOG_OUT = '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line>';
  const DEVICES = '<rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line>';

  let open = $state(false);
  let button = $state<HTMLButtonElement>();
  const name = $derived(email.split("@")[0] || email);
</script>

<button
  bind:this={button}
  type="button"
  class="avatar-trigger"
  aria-label="Account menu"
  aria-haspopup="menu"
  aria-expanded={open}
  onclick={() => (open = !open)}
>
  <Avatar {email} />
</button>

{#snippet card()}
  <div class="card">
    <Avatar {email} size="lg" />
    <div class="who">
      <span class="name">{name}</span>
      <span class="email">{email}</span>
    </div>
  </div>
{/snippet}

{#if open}
  <CommandMenu
    {commands}
    anchor={button}
    top={card}
    entries={[
      ...(plan ? [{ id: "nav.settingsSection" as const, args: { section: "plan" }, label: plan.label, hint: plan.mark, pill: true, icon: plan.icon }] : []),
      { id: "theme.pick", icon: ICONS.theme, label: "Theme" },
      { id: "nav.settings", icon: ICONS.settings },
      { id: "account.signOut", icon: LOG_OUT, divided: true },
      { id: "account.signOutAll", icon: DEVICES },
    ]}
    onclose={() => (open = false)}
  />
{/if}

<style>
  .avatar-trigger {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    /* As big as an icon button beside it (top bar controls 2026-11-30). */
    width: 2rem;
    height: 2rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-full);
    background: transparent;
    cursor: var(--cursor-hand);
    transition: box-shadow var(--transition-duration-fast) var(--ease-out);
  }
  /* Open or hovered: a ring around the avatar, not a fill behind it. */
  .avatar-trigger[aria-expanded="true"] {
    box-shadow: 0 0 0 2px var(--accent);
  }
  @media (hover: hover) and (pointer: fine) {
    .avatar-trigger:hover {
      box-shadow: 0 0 0 2px var(--accent);
    }
  }
  /* 44px on a coarse pointer, like every control. */
  @media (pointer: coarse) {
    .avatar-trigger {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .avatar-trigger {
      transition: none;
    }
  }
  .card {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-width: 14rem;
    max-width: 18rem;
  }
  .who {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    min-width: 0;
  }
  .name,
  .email {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name {
    font-size: var(--text-15);
    font-weight: 600;
    color: var(--popover-foreground);
  }
  .email {
    font-size: var(--text-15);
    color: var(--muted-foreground);
  }
</style>
