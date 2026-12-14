<script lang="ts">
  import { address, catalog, type AssistantKey, type CatalogEntry } from "../../assistants";
  import { Button } from "../../ui";
  import AssistantMark from "./AssistantMark.svelte";

  // Settings → AI assistants, part 1: Connect (AI assistants spec §1.1). The intro (what an assistant can and cannot do),
  // a tile per named assistant of the catalogue (one data module with the public /ai page), three to a row, and "Another
  // app" (Other) under them; picking one shows its way in under the tiles: the one-click link when it has one,
  // its steps, a coding agent's command, the address with a large Copy, the sign-in line and, for a coding agent, "Copy a
  // message for your agent" with the message itself in a disclosure, opened when copying it fails (the person then selects
  // it by hand). Local UI only: picking a tile and copying change no data. The copy's
  // outcome is one live line, "Copied." or an alert when the clipboard refuses.
  let { origin, clipboard }: { origin: string; clipboard: { writeText(text: string): Promise<void> } | undefined } = $props();

  const entries = $derived(catalog(origin));
  const url = $derived(address(origin));
  let picked = $state<AssistantKey>();
  const entry = $derived(entries.find((e) => e.key === picked));
  const other = $derived(entries.find((e) => e.key === "other"));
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
  <div class="head">
    <h4 class="title">Connect</h4>
    <p class="note">
      An assistant can see your tasks, lists, tags and calendar and, if you let it, create and change tasks and lists and move
      them to Trash. It can't delete anything for good or touch your settings, account or plan. Everything it changes shows up
      here and can be undone.
    </p>
  </div>
  <div class="tiles" role="group" aria-label="Assistants">
    {#each entries as e (e.key)}
      {#if e.key !== "other"}
        <button type="button" class="tile" aria-pressed={picked === e.key} onclick={() => pick(e)}>
          <AssistantMark known={e.key} size="tile" />
          <span class="name">{e.name}</span>
        </button>
      {/if}
    {/each}
  </div>
  {#if other}
    <button type="button" class="another" aria-pressed={picked === other.key} onclick={() => pick(other)}>
      <span class="plus" aria-hidden="true">+</span>Another app
    </button>
  {/if}

  {#if entry}
    <div class="card panel">
      {#if entry.oneClick}
        <div><a class="cta" href={entry.oneClick.href}>{entry.oneClick.label}</a></div>
      {/if}
      <ol class="steps">
        {#each entry.steps as step, i (i)}<li>{step}</li>{/each}
      </ol>
      <div class="copies">
        {#if entry.command}
          {@const command = entry.command}
          <div class="copyable">
            <pre class="code commands">{#each command.split("\n") as line, i (i)}{i > 0 ? "\n" : ""}<span class="line">{line}</span>{/each}</pre>
            <Button onclick={() => copy(command)}>Copy<span class="sr">{command.includes("\n") ? " the commands" : " the command"}</span></Button>
          </div>
        {/if}
        <div class="copyable">
          <code class="code address">{url}</code>
          <Button variant="primary" onclick={() => copy(url)}>Copy<span class="sr"> the address</span></Button>
        </div>
        <p class="note">You'll sign in to todopia and press Allow — no keys to copy.</p>
      </div>
      {#if entry.agentMessage}
        {@const message = entry.agentMessage}
        <div class="agent">
          <div class="agent-row">
            <Button onclick={() => copyMessage(message)}>Copy a message for your agent</Button>
            <p class="note">Paste it into {entry.name}: it connects todopia itself and shows today's plan.</p>
          </div>
          <!-- `open` + `ontoggle`, not `bind:open`: the binding's runtime helper would land in the shell's shared chunk. -->
          <details class="message" open={messageOpen} ontoggle={(e) => (messageOpen = e.currentTarget.open)}>
            <summary>Show the message</summary>
            <pre class="code">{message}</pre>
          </details>
        </div>
      {/if}
      <!-- Always in the tree, so the live region announces; out of the layout while it is empty. -->
      <p class="note" class:sr={copied === ""} role="status">{copied}</p>
      {#if copyFailed}<p class="alert" role="alert">Couldn't copy. Select the text and copy it yourself.</p>{/if}
    </div>
  {/if}
</div>

<style>
  .part {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .head {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .title {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-15);
    font-weight: 500;
  }
  /* Three to a row at most: the nine assistants make a square, whatever the pane's width. */
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(max(7rem, calc((100% - 2 * var(--space-2)) / 3)), 1fr));
    gap: var(--space-2);
  }
  .tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    min-width: 0;
    padding: var(--space-4) var(--space-2) var(--space-3);
    border: 0;
    border-radius: var(--radius-lg);
    background: var(--card);
    color: var(--card-foreground);
    font: inherit;
    font-size: var(--text-15);
    cursor: var(--cursor-hand);
  }
  .name {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tile:hover,
  .another:hover {
    background: color-mix(in oklab, var(--accent) 60%, var(--card));
  }
  .tile[aria-pressed="true"],
  .another[aria-pressed="true"] {
    background: var(--accent);
    color: var(--accent-foreground);
    font-weight: 500;
  }
  /* Any other app, by the address: quieter than the assistants' tiles. */
  .another {
    display: inline-flex;
    align-items: center;
    align-self: flex-start;
    gap: var(--space-2);
    height: 2rem;
    margin-top: calc(var(--space-1) * -1);
    padding: 0 var(--space-3) 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-15);
    cursor: var(--cursor-hand);
  }
  .plus {
    width: 1rem;
    text-align: center;
  }
  .tile:focus-visible,
  .another:focus-visible,
  .cta:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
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
  .copies {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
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
  /* One command a line; a long one wraps under its own start, indented, so it never reads as the next command. */
  .commands {
    white-space: normal;
  }
  .line {
    display: block;
    padding-left: 2ch;
    text-indent: -2ch;
    white-space: pre-wrap;
  }
  /* The agent's message: its own step, under the groove of the ground. */
  .agent {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-top: var(--space-4);
    border-top: 1px solid var(--background);
  }
  .agent-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-3);
  }
  .agent-row .note {
    flex: 1 1 12rem;
  }
  .message summary {
    color: var(--muted-foreground);
    font-size: var(--text-15);
    cursor: var(--cursor-hand);
  }
  .message .code {
    margin-top: var(--space-2);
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
    .cta,
    .another {
      height: 2.75rem;
    }
  }
</style>
