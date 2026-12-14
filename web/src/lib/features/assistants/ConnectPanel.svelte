<script lang="ts">
  import { address, catalog, MARKS, type AssistantKey, type CatalogEntry } from "../../assistants";
  import { Button } from "../../ui";

  // Settings → AI assistants, part 1: Connect (AI assistants spec §1.1). A tile per assistant of the catalogue (one data
  // module with the public /ai page); picking one shows its way in under the tiles: the one-click link when it has one,
  // its steps, a coding agent's command, the address with a large Copy, the sign-in line and, for a coding agent, "Copy a
  // message for your agent" with the message itself in a disclosure, opened when copying it fails (the person then selects
  // it by hand). The note under it is always there. Local UI only: picking a tile and copying change no data. The copy's
  // outcome is one live line, "Copied." or an alert when the clipboard refuses.
  let { origin, clipboard }: { origin: string; clipboard: { writeText(text: string): Promise<void> } | undefined } = $props();

  const entries = $derived(catalog(origin));
  const url = $derived(address(origin));
  let picked = $state<AssistantKey>();
  const entry = $derived(entries.find((e) => e.key === picked));
  let copied = $state<"" | "Copied.">("");
  let copyFailed = $state(false);
  /** The agent message's disclosure: open once copying the message failed, so its text can be selected. */
  let messageOpen = $state(false);

  function pick(e: CatalogEntry) {
    picked = e.key;
    copied = "";
    copyFailed = false;
    messageOpen = false;
  }

  /** Whether the text reached the clipboard. */
  async function copy(text: string): Promise<boolean> {
    copied = "";
    copyFailed = false;
    try {
      if (!clipboard) throw new Error("no clipboard");
      await clipboard.writeText(text);
      copied = "Copied.";
      return true;
    } catch {
      // A page without the permission, an unfocused document, or no clipboard API on an insecure origin: the person
      // copies the shown text by hand.
      copyFailed = true;
      return false;
    }
  }

  async function copyMessage(message: string) {
    if (!(await copy(message))) messageOpen = true;
  }
</script>

<div class="part">
  <h4 class="title">Connect</h4>
  <div class="tiles" role="group" aria-label="Assistants">
    {#each entries as e (e.key)}
      <button type="button" class="tile" aria-pressed={picked === e.key} onclick={() => pick(e)}>
        <span class="mark" aria-hidden="true">{MARKS[e.key].initial}</span>
        <span class="name">{e.name}</span>
      </button>
    {/each}
  </div>

  {#if entry}
    <div class="card panel">
      {#if entry.oneClick}
        <div><a class="cta" href={entry.oneClick.href}>{entry.oneClick.label}</a></div>
      {/if}
      <ol class="steps">
        {#each entry.steps as step, i (i)}<li>{step}</li>{/each}
      </ol>
      {#if entry.command}
        {@const command = entry.command}
        <div class="copyable">
          <pre class="code">{command}</pre>
          <Button onclick={() => copy(command)}>Copy<span class="sr">{command.includes("\n") ? " the commands" : " the command"}</span></Button>
        </div>
      {/if}
      <div class="copyable">
        <code class="code address">{url}</code>
        <Button variant="primary" onclick={() => copy(url)}>Copy<span class="sr"> the address</span></Button>
      </div>
      <p class="note">You'll sign in to todopia and press Allow — no keys to copy.</p>
      {#if entry.agentMessage}
        {@const message = entry.agentMessage}
        <div class="agent">
          <Button onclick={() => copyMessage(message)}>Copy a message for your agent</Button>
          <p class="note">Paste it into {entry.name}: it connects todopia itself and shows today's plan.</p>
        </div>
        <!-- `open` + `ontoggle`, not `bind:open`: the binding's runtime helper would land in the shell's shared chunk. -->
        <details class="message" open={messageOpen} ontoggle={(e) => (messageOpen = e.currentTarget.open)}>
          <summary>Show the message</summary>
          <pre class="code">{message}</pre>
        </details>
      {/if}
      <!-- Always in the tree, so the live region announces; out of the layout while it is empty. -->
      <p class="note" class:sr={copied === ""} role="status">{copied}</p>
      {#if copyFailed}<p class="alert" role="alert">Couldn't copy. Select the text and copy it yourself.</p>{/if}
    </div>
  {/if}

  <p class="note">
    An assistant can see your tasks, lists, tags and calendar and, if you let it, create and change tasks and lists and move them
    to Trash. It can't delete anything for good or touch your settings, account or plan. Everything it changes shows up here and
    can be undone.
  </p>
</div>

<style>
  .part {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .title {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-15);
    font-weight: 500;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
    gap: var(--space-2);
  }
  .tile {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 2.75rem;
    padding: var(--space-2) var(--space-3);
    border: 0;
    border-radius: var(--radius-md);
    background: var(--card);
    color: var(--card-foreground);
    font: inherit;
    font-size: var(--text-15);
    text-align: left;
    cursor: var(--cursor-hand);
  }
  .tile:hover {
    background: color-mix(in oklab, var(--accent) 60%, var(--card));
  }
  .tile[aria-pressed="true"] {
    background: var(--accent);
    color: var(--accent-foreground);
    font-weight: 500;
  }
  .tile:focus-visible,
  .cta:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
  /* A neutral initial-letter tile, not a vendor's logo (lib/assistants/marks.ts). */
  .mark {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 1.75rem;
    height: 1.75rem;
    border-radius: var(--radius-sm);
    background: var(--muted);
    color: var(--muted-foreground);
    font-size: var(--text-12);
    font-weight: 600;
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border-radius: var(--radius-lg);
    background: var(--card);
    color: var(--card-foreground);
  }
  .steps {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding-left: var(--space-5);
    font-size: var(--text-15);
    list-style: decimal;
  }
  .steps li::marker {
    color: var(--muted-foreground);
  }
  .copyable {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .code {
    flex: 1 1 14rem;
    min-width: 0;
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background: var(--muted);
    font-family: var(--font-mono);
    font-size: var(--text-15);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .address {
    font-weight: 600;
  }
  .message summary {
    color: var(--muted-foreground);
    font-size: var(--text-15);
    cursor: var(--cursor-hand);
  }
  .message .code {
    margin-top: var(--space-2);
  }
  .agent {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-3);
  }
  /* The one-click install link, in the primary button's look. */
  .cta {
    display: inline-flex;
    align-items: center;
    height: 2rem;
    padding: 0 var(--space-4);
    border-radius: var(--radius-control);
    background: var(--primary);
    color: var(--primary-foreground);
    font-size: var(--text-15);
    font-weight: 600;
    text-decoration: none;
  }
  .note,
  .alert {
    margin: 0;
    font-size: var(--text-15);
    overflow-wrap: anywhere;
  }
  .note {
    color: var(--muted-foreground);
  }
  .alert {
    color: var(--pop-red-ink);
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @media (pointer: coarse) {
    .cta {
      height: 2.75rem;
    }
  }
</style>
