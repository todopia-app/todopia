<script lang="ts">
  import type { Commands, EffectOutcome } from "../commands";
  import { CALENDARS_HELP } from "../model/external-calendars";
  import { isAppPassword, linkMessage } from "../model/calendar-providers";
  import type { LinkWish } from "../model/calendar-intent";
  import { Button, TextInput } from "../ui";

  // A calendar by its link (spec 2026-12-20 §3.1, ADR 0084), in place of the calendars' list while it is open: Outlook's
  // three steps and the field, any other calendar's field alone, or a new link for a calendar whose old one stopped
  // working (`account`); iCloud's steps with the Apple Account's email and an app-specific password. What has not the form
  // of one is refused here and sent nowhere: people paste their main password. The server reads the link before it answers, so a wrong one is said here, beside the field, and
  // the pasted text stays to be corrected. Links and passwords are secrets: they live in these fields only.
  let {
    commands,
    source,
    account,
    email: known = "",
    onclose,
  }: { commands: Commands; source: LinkWish["source"]; account?: string; email?: string; onclose: () => void } = $props();

  // Where Outlook keeps "Publish a calendar": a work or school account's site and a personal one's.
  const OUTLOOK_WORK = "https://outlook.office.com/calendar/options/calendar/SharedCalendars";
  const OUTLOOK_HOME = "https://outlook.live.com/calendar/0/options/calendar/SharedCalendars";

  const APPLE_PASSWORDS = "https://account.apple.com/account/manage";

  let url = $state("");
  // svelte-ignore state_referenced_locally
  let email = $state(known);
  let password = $state("");
  let error = $state<string>();
  let busy = $state(false);
  const icloud = $derived(source === "icloud");
  const title = $derived(icloud ? (account !== undefined ? "Reconnect iCloud" : "Connect iCloud Calendar") : account !== undefined ? "Replace the link" : source === "outlook" ? "Connect Outlook" : "Add a calendar link");
  const uid = $props.id();

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    if (icloud ? email.trim() === "" || password.trim() === "" : url.trim() === "") {
      error = icloud ? "Enter your Apple Account email and the app-specific password." : "Paste the link first.";
      return;
    }
    if (icloud && !isAppPassword(password)) {
      error = linkMessage("not_app_password");
      return;
    }
    busy = true;
    error = undefined;
    const ran = icloud ? commands.run("calendars.connectICloud", { email, password }) : commands.run("calendars.addLink", account === undefined ? { url } : { url, account });
    const outcome = await (ran as Promise<EffectOutcome> | string);
    busy = false;
    if (typeof outcome === "object" && outcome.ok) onclose();
    else error = linkMessage(typeof outcome === "object" && !outcome.ok ? outcome.detail : undefined, icloud);
  }
</script>

<form class="link-form" aria-labelledby="{uid}-title" onsubmit={submit} novalidate>
  <h3 id="{uid}-title" class="title">{title}</h3>
  {#if source === "outlook"}
    <ol class="steps">
      <li>
        Open Outlook's calendar settings:
        <a href={OUTLOOK_WORK} target="_blank" rel="noopener noreferrer">work or school</a> ·
        <a href={OUTLOOK_HOME} target="_blank" rel="noopener noreferrer">personal</a>
        <span class="path">Settings → Calendar → Shared calendars</span>
      </li>
      <li>Under <strong>Publish a calendar</strong>, choose your calendar and <strong>Can view all details</strong>.</li>
      <li>Press <strong>Publish</strong> and copy the <strong>ICS</strong> link.</li>
    </ol>
  {:else if icloud}
    {#if account !== undefined}
      <p class="lead">Apple stopped accepting the password. Changing your Apple password turns off every app-specific one.</p>
    {/if}
    <ol class="steps">
      <li>
        Open <a href={APPLE_PASSWORDS} target="_blank" rel="noopener noreferrer">account.apple.com</a> and sign in.
        <span class="path">Sign-In and Security → App-Specific Passwords</span>
      </li>
      <li>Press <strong>+</strong>, name it <strong>todopia</strong> and copy the password.</li>
      <li>Enter it here with your Apple Account email.</li>
    </ol>
  {:else}
    <p class="lead">Paste the calendar's ICS link. Calendars that can be shared usually have one in their settings.</p>
  {/if}
  {#if icloud}
    <TextInput bind:value={email} label="Apple Account email" type="email" autofocus={known === ""} attrs={{ autocomplete: "off", autocapitalize: "off", spellcheck: false, oninput: () => (error = undefined) }} />
    <TextInput
      bind:value={password}
      label="App-specific password"
      placeholder="xxxx-xxxx-xxxx-xxxx"
      type="password"
      autofocus={known !== ""}
      attrs={{
        "aria-invalid": error !== undefined,
        "aria-describedby": error !== undefined ? `${uid}-error` : `${uid}-secret`,
        autocomplete: "off",
        oninput: () => (error = undefined),
      }}
    />
  {:else}
    <TextInput
      bind:value={url}
      placeholder="https://….ics"
      autofocus
      attrs={{
        "aria-label": "ICS link",
        "aria-invalid": error !== undefined,
        "aria-describedby": error !== undefined ? `${uid}-error` : `${uid}-secret`,
        autocomplete: "off",
        autocapitalize: "off",
        spellcheck: false,
        inputmode: "url",
        oninput: () => (error = undefined),
      }}
    />
  {/if}
  {#if error !== undefined}
    <p id="{uid}-error" class="error" role="alert">{error}</p>
  {:else}
    <p id="{uid}-secret" class="note">
      {icloud
        ? "Todopia keeps the password encrypted and reads only your calendars with it. Apple lets such a password open mail and contacts too."
        : "Anyone with this link can see the calendar. Todopia keeps it encrypted."}
    </p>
  {/if}
  <div class="actions">
    <a class="help" href={CALENDARS_HELP} target="_blank" rel="noopener noreferrer">{source === "outlook" ? "No “Publish a calendar”?" : icloud ? "Need help?" : "Where do I find it?"}</a>
    <Button variant="ghost" onclick={onclose}>Cancel</Button>
    <Button variant="primary" type="submit" disabled={busy}>{busy ? "Checking…" : icloud ? "Connect" : account !== undefined ? "Replace" : "Connect"}</Button>
  </div>
</form>

<style>
  .link-form {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    max-width: 24rem;
    font-size: var(--text-13);
  }
  .title {
    margin: 0;
    font-size: var(--text-13);
    font-weight: 600;
  }
  .steps {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin: 0;
    padding-left: 1.125rem;
    line-height: 1.45;
  }
  .steps strong {
    font-weight: 600;
  }
  .path {
    display: block;
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  a {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }
  .lead,
  .note,
  .error {
    margin: 0;
    line-height: 1.45;
  }
  .note {
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .error {
    color: var(--destructive);
    font-size: var(--text-12);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 0.375rem;
  }
  .help {
    margin-right: auto;
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
</style>
