<script lang="ts">
  // The account's mark: the email's first letter in a quiet neutral circle (owner 2026-11-30: no colour). `md` in the
  // top bar, `lg` in the account menu's card.
  let { email, size = "md" }: { email: string; size?: "md" | "lg" } = $props();
  const initial = $derived([...email.trim()][0]?.toUpperCase() ?? "?");
</script>

<span class="avatar {size}" aria-hidden="true">{initial}</span>

<style>
  .avatar {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    box-sizing: border-box;
    border-radius: var(--radius-full);
    background: var(--pop-neutral-surface);
    box-shadow: inset 0 0 0 1px var(--pop-neutral-border);
    color: var(--pop-neutral-ink);
    font-weight: 600;
    line-height: 1;
    user-select: none;
  }
  .md {
    width: 1.5rem;
    height: 1.5rem;
    font-size: 0.75rem;
  }
  .lg {
    width: 2.25rem;
    height: 2.25rem;
    font-size: 1rem;
  }
</style>
