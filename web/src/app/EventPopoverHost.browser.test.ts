import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { create } from "@bufbuild/protobuf";
import "../lib/ui/tokens.css";
import { ExternalEventSchema, ScheduleKind } from "../lib/core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../test/commands-fixtures";
import { calendarAccount, externalCalendar, externalEvent, ts } from "../../test/sync-fixtures";
import * as popoverChunk from "../lib/features/calendar/event-popover-chunk";
import EventPopoverHost from "./EventPopoverHost.svelte";
import { createEventPort } from "./event-port.svelte";

// The `openEvent` port's host (spec 2026-11-27 §5.4): the popover beside its event's card, closed by Esc or when the
// event leaves the device.

// The popover's loader, real unless a test makes it fail once.
vi.mock("../lib/features/calendar/event-popover-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/features/calendar/event-popover-chunk")>();
  return { ...real, loadEventPopover: vi.fn(real.loadEventPopover) };
});

let card: HTMLElement | undefined;
afterEach(() => {
  card?.remove();
  card = undefined;
});

function setup() {
  card = document.createElement("div");
  card.dataset.eventId = "e1";
  card.innerHTML = '<button type="button" data-popover-placement="right-start" style="position:fixed;left:80px;top:80px;width:100px;height:40px">card</button>';
  document.body.append(card);
  const engine = fakeEngine({
    reactive: true,
    calendarAccounts: [calendarAccount("a1")],
    externalCalendars: [externalCalendar("c1", { accountId: "a1", name: "Meetings" })],
    externalEvents: [externalEvent("e1", { title: "Sync", scheduleKind: ScheduleKind.TIMED, startAt: ts(0), endAt: ts(3_600_000), tz: "UTC" })],
  });
  const events = createEventPort();
  render(EventPopoverHost, { props: { engine, events, zone: "UTC", hour12: false } });
  return { engine, events };
}

const popover = () => document.querySelector('[role="dialog"][aria-label="Sync"]');

describe("EventPopoverHost", () => {
  it("opens beside the event's card on openEvent and closes on Esc", async () => {
    const { events } = setup();
    expect(popover()).toBeNull();
    events.port.openEvent("e1");
    await expect.poll(popover).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(popover).toBeNull();
    expect(events.current).toBeNull();
  });

  it("closes when the event leaves the device; an event without a card opens nothing", async () => {
    const { engine, events } = setup();
    events.port.openEvent("e1");
    await expect.poll(popover).not.toBeNull();
    engine.externalEventRows.delete("e1");
    await expect.poll(popover).toBeNull();
    expect(events.current).toBeNull();
    engine.externalEventRows.set("e2", create(ExternalEventSchema, { id: "e2", calendarId: "c1", title: "Elsewhere" }));
    events.port.openEvent("e2");
    await expect.poll(() => events.current).toBeNull();
  });

  it("a failed load closes the request, and the next open loads it again (offline, then online)", async () => {
    vi.mocked(popoverChunk.loadEventPopover).mockRejectedValueOnce(new Error("offline"));
    const { events } = setup();
    events.port.openEvent("e1");
    await expect.poll(() => events.current).toBeNull();
    expect(popover()).toBeNull();
    events.port.openEvent("e1");
    await expect.poll(popover).not.toBeNull();
  });
});
