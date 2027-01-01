<script lang="ts">
  import { t as tr, tc } from "../../core/i18n";
  import { EventResponse, ScheduleKind } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { dateOfEpochDay, epochDayOfIso, formatDay, formatTime, formatTimeRange, wallClock } from "../../core/time";
  import { accountLabel, openLabel } from "../../model/calendar-providers";
  import { eventLook } from "../../model/external-calendars";
  import type { SyncEngine } from "../../sync";
  import { Popover } from "../../ui";

  // An external event's popover (spec 2026-11-27 §5.4, ADR 0045), a lazy chunk the app's host mounts beside the
  // event's card or bar: read-only, what the event says — its title in its calendar's hue, when (in the view's zone,
  // dates only for an all-day event), its calendar and account, the meeting link ("Join <host>", a new tab), the
  // location, the person's answer to an invitation (none for their own event), "Repeats", the description as text
  // with its http(s) links (never HTML) clamped to ten lines with "Show more", and the event's own page ("Open in Google Calendar ↗", by its provider).
  // `Esc` and a press outside close it (`ui/Popover`).
  let {
    engine,
    eventId,
    anchor,
    zone,
    hour12,
    onclose,
  }: {
    engine: SyncEngine;
    eventId: string;
    anchor: HTMLElement | null;
    zone: string;
    hour12: boolean;
    onclose: (reason: "outside" | "escape") => void;
  } = $props();

  const event = $derived(engine.externalEvent(eventId));
  const calendar = $derived(event ? engine.externalCalendar(event.calendarId) : undefined);
  const account = $derived(calendar ? engine.calendarAccounts().find((a) => a.id === calendar.accountId) : undefined);
  const look = $derived(event && calendar ? eventLook(event, calendar) : undefined);
  const placement = $derived(anchor?.dataset.popoverPlacement === "bottom-start" ? "bottom-start" : "right-start");

  const ms = (t: { seconds: bigint; nanos: number }) => Number(t.seconds) * 1000 + Math.floor(t.nanos / 1e6);
  const day = (d: number) => formatDay(dateOfEpochDay(d), "chip");

  /** When, in the view's zone: "Fri 27 Nov, 10:00–11:00", a span over days, or the dates of an all-day event. */
  const when = $derived.by(() => {
    if (!event) return "";
    if (event.scheduleKind === ScheduleKind.ALL_DAY) {
      const from = epochDayOfIso(event.startDate);
      if (from === undefined) return "";
      const to = Math.max(from, epochDayOfIso(event.endDate) ?? from);
      return to === from ? day(from) : `${day(from)} – ${day(to)}`;
    }
    if (event.startAt === undefined) return "";
    const startMs = ms(event.startAt);
    const endMs = Math.max(startMs, event.endAt ? ms(event.endAt) : startMs);
    const s = wallClock(startMs, zone);
    if (endMs === startMs) return `${day(s.day)}, ${formatTime(s.minute, hour12)}`;
    // Within one day (its end's last millisecond on it: an end at midnight reads 24:00 of that day, as a card).
    const last = wallClock(endMs - 1, zone);
    if (last.day === s.day) {
      const r = formatTimeRange(s.minute, last.minute + 1, hour12);
      return `${day(s.day)}, ${r.start}–${r.end}`;
    }
    // Over days: the end named on its own day and clock (Wed 00:00, never Tue 24:00 or a 12-hour "12:00 AM" of Tue).
    const e = wallClock(endMs, zone);
    return `${day(s.day)} ${formatTime(s.minute, hour12)} – ${day(e.day)} ${formatTime(e.minute, hour12)}`;
  });

  /** The meeting service's name for "Join …": a known host by name, else the link's host. */
  function hostName(url: string): string | undefined {
    let host = "";
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return undefined;
    }
    const is = (h: string) => host === h || host.endsWith(`.${h}`);
    if (host === "meet.google.com") return "Google Meet";
    if (is("zoom.us")) return "Zoom";
    if (host === "teams.microsoft.com" || host === "teams.live.com") return "Microsoft Teams";
    if (is("webex.com")) return "Webex";
    return host;
  }

  const answer = $derived(
    event?.response === EventResponse.ACCEPTED ? tc("meeting", "Going") : event?.response === EventResponse.TENTATIVE ? tc("meeting", "Maybe") : event?.response === EventResponse.NEEDS_ACTION ? tr("Not answered") : undefined,
  );

  /** The description as text with its http(s) links; a link's trailing punctuation stays text. */
  const parts = $derived.by((): { text: string; url?: true }[] => {
    const text = event?.description ?? "";
    const out: { text: string; url?: true }[] = [];
    let last = 0;
    for (const m of text.matchAll(/https?:\/\/[^\s<>"']+/g)) {
      const url = m[0].replace(/[.,;:!?)\]]+$/, "");
      if (m.index > last) out.push({ text: text.slice(last, m.index) });
      out.push({ text: url, url: true });
      last = m.index + url.length;
    }
    if (last < text.length) out.push({ text: text.slice(last) });
    return out;
  });

  let desc = $state<HTMLElement>();
  let expanded = $state(false);
  let overflows = $state(false);
  $effect(() => {
    void parts;
    if (desc && !expanded) overflows = desc.scrollHeight > desc.clientHeight + 1;
  });
</script>

{#if event && look}
  <Popover {anchor} open label={look.title} {placement} {onclose}>
    <div class="event-popover" style:--hue-ink={`var(--pop-${look.hue}-ink)`}>
      <h2 class="title"><span class="dot" aria-hidden="true"></span>{look.title}</h2>
      <p class="line" data-when>{when}</p>
      {#if calendar}<p class="line muted">{calendar.name}{account ? ` · ${accountLabel(account)}` : ""}</p>{/if}
      {#if event.conferenceUrl}
        {@const service = hostName(event.conferenceUrl)}
        <a class="join" href={event.conferenceUrl} target="_blank" rel="noopener noreferrer">{service === undefined ? tr("Join meeting") : tr("Join {service}", { service })}</a>
      {/if}
      {#if event.location}<p class="line">{event.location}</p>{/if}
      {#if answer}<p class="line muted">{tr("You: {answer}", { answer })}</p>{/if}
      {#if event.recurring}<p class="line muted">{tr("Repeats")}</p>{/if}
      {#if parts.length > 0}
        <p class="description" class:clamped={!expanded} bind:this={desc} data-description>
          {#each parts as p, i (i)}{#if p.url}<a href={p.text} target="_blank" rel="noopener noreferrer">{p.text}</a>{:else}{p.text}{/if}{/each}
        </p>
        {#if overflows && !expanded}<button type="button" class="more" onclick={() => (expanded = true)}>{tr("Show more")}</button>{/if}
      {/if}
      {#if event.htmlLink}<a class="open" href={event.htmlLink} target="_blank" rel="noopener noreferrer">{openLabel(account)}</a>{/if}
    </div>
  </Popover>
{/if}

<style>
  .event-popover {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    box-sizing: border-box;
    width: min(22rem, 90vw);
    max-height: min(32rem, 80vh);
    padding: 1rem;
    overflow-y: auto;
    font-size: var(--text-13);
    line-height: 1.375rem;
  }
  .title {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    margin: 0;
    font-size: var(--text-18, 1.125rem);
    font-weight: var(--weight-title);
    overflow-wrap: anywhere;
  }
  .dot {
    flex: none;
    width: 0.625rem;
    height: 0.625rem;
    border-radius: var(--radius-full);
    background: var(--hue-ink);
  }
  .line {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--muted-foreground);
  }
  .join {
    align-self: flex-start;
    padding: 0.25rem 0.75rem;
    border-radius: var(--radius-control);
    background: var(--primary);
    color: var(--primary-foreground);
    font-weight: var(--weight-title);
    text-decoration: none;
  }
  .description {
    margin: 0.25rem 0 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .clamped {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 10;
    line-clamp: 10;
  }
  .description a,
  .open {
    color: var(--hue-ink);
  }
  .more {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--hue-ink);
    font: inherit;
    cursor: var(--cursor-hand);
  }
  .open {
    margin-top: 0.25rem;
    text-decoration: none;
  }
</style>
